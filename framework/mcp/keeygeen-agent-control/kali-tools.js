import {promises as fs, constants} from 'node:fs';
import path from 'node:path';
import os from 'node:os';

/** Read executable presence only. Never execute or probe discovered programs. */
export async function readKaliTools({env=process.env,extraDirs=['/home/kali/keeygcn/.tool-venv/bin','/home/kali/PentestGPT/pentestgpt_agent/.venv/bin','/home/kali/pentestagent/venv/bin'],limit=6000}={}) {
  const pathDirs=(env.PATH||'/usr/local/bin:/usr/bin:/bin').split(path.delimiter).filter(p=>path.isAbsolute(p));
  const dirs=[...new Set([...pathDirs,...extraDirs])];
  const seenDirs=new Set(),seenNames=new Map(),warnings=[],scannedDirectories=[];
  let truncated=false;
  for(const directory of dirs){
    let real,entries;
    try{real=await fs.realpath(directory);if(seenDirs.has(real))continue;entries=await fs.readdir(directory,{withFileTypes:true});}
    catch(e){if(e.code!=='ENOENT')warnings.push({directory,code:e.code||'UNREADABLE'});continue;}
    seenDirs.add(real);scannedDirectories.push(directory);
    for(let offset=0;offset<entries.length;offset+=64){
      const batch=await Promise.all(entries.slice(offset,offset+64).map(async entry=>{
        if(!entry.isFile()&&!entry.isSymbolicLink())return null;
        const filename=path.join(directory,entry.name);
        try{const stat=await fs.stat(filename);if(!stat.isFile())return null;await fs.access(filename,constants.X_OK);return {name:entry.name,path:filename,inPath:pathDirs.includes(directory)};}catch{return null;}
      }));
      for(const tool of batch.filter(Boolean)){
        const previous=seenNames.get(tool.name);
        if(previous){previous.alternatePaths.push(tool.path);continue;}
        if(seenNames.size>=limit){truncated=true;continue;}
        seenNames.set(tool.name,{...tool,alternatePaths:[]});
      }
    }
  }
  return {source:'container-filesystem',host:os.hostname(),platform:process.platform,observedAt:new Date().toISOString(),selectable:false,executionVerified:false,scannedDirectories,warnings,truncated,tools:[...seenNames.values()].sort((a,b)=>a.name.localeCompare(b.name))};
}
