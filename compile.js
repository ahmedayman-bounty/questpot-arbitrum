const fs=require('fs'),solc=require('solc');
const sources={};for(const f of ['QuestPot.sol','MockUSDG.sol'])sources[f]={content:fs.readFileSync('contracts/'+f,'utf8')};
const input={language:'Solidity',sources,settings:{optimizer:{enabled:true,runs:200},outputSelection:{'*':{'*':['abi','evm.bytecode.object']}}}};
const out=JSON.parse(solc.compile(JSON.stringify(input)));
const errs=(out.errors||[]).filter(e=>e.severity==='error');
if(errs.length){console.log(errs.map(e=>e.formattedMessage).join('\n'));process.exit(1);}
fs.mkdirSync('build',{recursive:true});
for(const [file,cs] of Object.entries(out.contracts))for(const [name,c] of Object.entries(cs)){
  fs.writeFileSync('build/'+name+'.json',JSON.stringify({abi:c.abi,bytecode:'0x'+c.evm.bytecode.object},null,2));
  console.log(name,'bytecode bytes',c.evm.bytecode.object.length/2);
}
