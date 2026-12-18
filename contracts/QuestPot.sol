// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Minimal ERC-20 surface. USDG (Paxos Global Dollar) is a plain ERC-20 on
/// Arbitrum One, so the escrow only needs these three calls.
interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @title QuestPot
/// @notice Escrowed bounty pots. A poster puts the reward into this contract
///         before anyone starts work, and the contract pays it out one
///         accepted finding at a time, out of that pot's own budget only.
contract QuestPot {
    struct Pot {
        address poster;
        uint64 deadline;
        uint256 reward; // paid per accepted finding
        uint256 budget; // escrow left for this pot
        uint256 paid; // total paid out of this pot
        uint32 findings; // number of findings submitted
        bool closed;
        string title;
    }

    struct Finding {
        address hunter;
        string uri;
        string hash;
        bool accepted;
    }

    IERC20 public immutable token;
    uint256 public potsCount;

    mapping(uint256 => Pot) private _pots;
    mapping(uint256 => mapping(uint256 => Finding)) private _findings;
    /// A hash already submitted to a pot cannot be submitted to it again.
    mapping(uint256 => mapping(bytes32 => bool)) private _seen;

    uint256 private _locked = 1;

    event PotOpened(uint256 indexed id, address indexed poster, string title, uint256 reward, uint256 escrow, uint64 deadline);
    event FindingSubmitted(uint256 indexed id, uint256 indexed index, address indexed hunter, string uri, string hash);
    event FindingAccepted(uint256 indexed id, uint256 indexed index, address indexed hunter, uint256 reward);
    event PotClosed(uint256 indexed id, address indexed poster, uint256 refunded);

    error NotPoster();
    error PotClosedAlready();
    error PastDeadline();
    error RewardAboveEscrow();
    error EmptyEscrow();
    error EmptyTitle();
    error DeadlineNotFuture();
    error NoSuchPot();
    error NoSuchFinding();
    error AlreadyAccepted();
    error EmptyFinding();
    error EmptyUri();
    error DuplicateFinding();
    error TransferFailed();
    error ZeroToken();
    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address token_) {
        if (token_ == address(0)) revert ZeroToken();
        token = IERC20(token_);
    }

    /// Open a pot and move `escrow` tokens from the poster into this contract.
    /// The escrow becomes that pot's budget; nothing else can spend it.
    function open(string calldata title, uint256 reward, uint64 deadline, uint256 escrow)
        external
        nonReentrant
        returns (uint256 id)
    {
        if (bytes(title).length == 0) revert EmptyTitle();
        if (escrow == 0) revert EmptyEscrow();
        if (reward == 0 || reward > escrow) revert RewardAboveEscrow();
        if (deadline <= block.timestamp) revert DeadlineNotFuture();

        // The budget is what actually arrived, not what was asked for. USDG
        // transfers the exact amount, so the two are equal; measuring the
        // balance delta means a token that takes a fee cannot leave a pot
        // advertising an escrow it does not hold.
        uint256 before = token.balanceOf(address(this));
        if (!token.transferFrom(msg.sender, address(this), escrow)) revert TransferFailed();
        uint256 received = token.balanceOf(address(this)) - before;
        if (received == 0) revert EmptyEscrow();
        if (reward > received) revert RewardAboveEscrow();

        id = ++potsCount;
        Pot storage p = _pots[id];
        p.poster = msg.sender;
        p.title = title;
        p.reward = reward;
        p.budget = received;
        p.deadline = deadline;

        emit PotOpened(id, msg.sender, title, reward, received, deadline);
    }

    /// Submit a finding to a pot. Anyone may submit while the pot is open and
    /// before its deadline. The write-up stays off chain; only its hash and a
    /// URI are recorded, so the chain holds proof of what was claimed.
    function submit(uint256 id, string calldata uri, string calldata hash) external returns (uint256 index) {
        Pot storage p = _pots[id];
        if (p.poster == address(0)) revert NoSuchPot();
        if (p.closed) revert PotClosedAlready();
        // No finding arrives at or after the deadline: the pot stops taking
        // work at that second, and the Stellar port uses the same boundary.
        if (block.timestamp >= p.deadline) revert PastDeadline();
        if (bytes(hash).length == 0) revert EmptyFinding();
        if (bytes(uri).length == 0) revert EmptyUri();

        bytes32 fingerprint = keccak256(abi.encode(msg.sender, hash));
        if (_seen[id][fingerprint]) revert DuplicateFinding();
        _seen[id][fingerprint] = true;

        index = p.findings;
        _findings[id][index] = Finding({hunter: msg.sender, uri: uri, hash: hash, accepted: false});
        p.findings = uint32(index + 1);
        emit FindingSubmitted(id, index, msg.sender, uri, hash);
    }

    /// Accept a finding and pay the hunter out of this pot's budget, in the
    /// same transaction. Only the poster may accept, a finding is paid once,
    /// and a pot that runs dry simply cannot accept more.
    function accept(uint256 id, uint256 index) external nonReentrant {
        Pot storage p = _pots[id];
        if (p.poster == address(0)) revert NoSuchPot();
        if (msg.sender != p.poster) revert NotPoster();
        if (p.closed) revert PotClosedAlready();
        if (index >= p.findings) revert NoSuchFinding();

        Finding storage f = _findings[id][index];
        if (f.accepted) revert AlreadyAccepted();
        if (f.hunter == address(0)) revert NoSuchFinding();
        if (p.budget < p.reward) revert RewardAboveEscrow();

        f.accepted = true;
        p.budget -= p.reward;
        p.paid += p.reward;

        if (!token.transfer(f.hunter, p.reward)) revert TransferFailed();
        emit FindingAccepted(id, index, f.hunter, p.reward);
    }

    /// Close a pot and refund exactly what is left of its own budget.
    function close(uint256 id) external nonReentrant {
        Pot storage p = _pots[id];
        if (p.poster == address(0)) revert NoSuchPot();
        if (msg.sender != p.poster) revert NotPoster();
        if (p.closed) revert PotClosedAlready();

        uint256 refund = p.budget;
        p.closed = true;
        p.budget = 0;

        if (refund > 0) {
            if (!token.transfer(p.poster, refund)) revert TransferFailed();
        }
        emit PotClosed(id, p.poster, refund);
    }

    // ---- views -----------------------------------------------------------

    function pot(uint256 id)
        external
        view
        returns (
            address poster,
            string memory title,
            uint256 reward,
            uint256 budget,
            uint256 paid,
            uint32 findingCount,
            uint64 deadline,
            bool closed
        )
    {
        Pot storage p = _pots[id];
        if (p.poster == address(0)) revert NoSuchPot();
        return (p.poster, p.title, p.reward, p.budget, p.paid, p.findings, p.deadline, p.closed);
    }

    function finding(uint256 id, uint256 index)
        external
        view
        returns (address hunter, string memory uri, string memory hash, bool accepted)
    {
        Finding storage f = _findings[id][index];
        if (f.hunter == address(0)) revert NoSuchFinding();
        return (f.hunter, f.uri, f.hash, f.accepted);
    }
}
