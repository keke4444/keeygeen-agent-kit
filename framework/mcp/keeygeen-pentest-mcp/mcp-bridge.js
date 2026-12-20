import http from 'node:http';import {promises as fs}from 'node:fs';import path from 'node:path';import {randomBytes,timingSafeEqual}from 'node:crypto';
export async function createMcpBridge({directory,invoke,port=3101}){
 const file=path.join(directory,'keeygeen-mcp-token');let token;try{token=(await fs.readFile(file,'utf8')).trim();}catch(e){if(e.code!=='ENOENT')throw e;token=randomBytes(32).toString('hex');await fs.writeFile(file,token,{mode:0o600});}
 const controllers=new Set();
 const server=http.createServer(async(req,res)=>{
  const controller=new AbortController();controllers.add(controller);const timeout=setTimeout(()=>controller.abort(),125000);res.on('close',()=>{if(!res.writableEnded)controller.abort();});
  try{
   const actual=Buffer.from(req.headers.authorization||'');const expected=Buffer.from('Bearer '+token);
   if(!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers.origin||!/^127\.0\.0\.1(?::\d+)?$/.test(req.headers.host||'')||actual.length!==expected.length||!timingSafeEqual(actual,expected)){res.writeHead(403);res.end('Forbidden');return;}
   if(req.method!=='POST'||req.url!=='/action'){res.writeHead(404);res.end();return;}
   let bytes=0,parts=[];for await(const part of req){bytes+=part.length;if(bytes>1024*1024)throw new Error('Request too large');parts.push(part);}
   const args=JSON.parse(Buffer.concat(parts).toString('utf8'));
   if(!['keeygeen','pentestgpt','pentestagent','duo','trio'].includes(args.mode)||typeof args.scopeId!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(args.scopeId))throw new Error('Invalid MCP mode or session scope');
   const value=await invoke(args,controller.signal);res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,value}));
  }catch(e){if(!res.headersSent)res.writeHead(400,{'Content-Type':'application/json'});if(!res.destroyed)res.end(JSON.stringify({ok:false,error:{code:e.code||'MCP_AGENT_ERROR',message:e.message}}));}
  finally{clearTimeout(timeout);controllers.delete(controller);}
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 return {address:server.address(),async close(){for(const c of controllers)c.abort();server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));}};
}
