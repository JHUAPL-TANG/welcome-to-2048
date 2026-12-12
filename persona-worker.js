// Local model inference. The only network access is this exhibit's static assets.
const siteBase=new URL('.',self.location.href),nativeFetch=self.fetch.bind(self);
self.fetch=(input,options={})=>{
  const url=new URL(typeof input==='string'?input:input.url||String(input),siteBase);
  if(url.origin!==siteBase.origin||!url.pathname.startsWith(siteBase.pathname))throw new Error('Only bundled exhibit files are available.');
  return nativeFetch(url.href,{...options,credentials:'omit',redirect:'error'});
};
let model=null,abort=null,revision=0,queue=Promise.resolve(),booting=false,closing=false,stage='startup';
let performanceProfile={tier:'unknown',tokensPerSecond:null,firstTokenMs:null,samples:0},targetReplyMs=12000;
function observeSpeed(tokens,elapsedMs,firstMs){
  const decodeMs=elapsedMs-(firstMs||0);if(tokens<3||decodeMs<20)return;
  const measured=(tokens-1)*1000/decodeMs,previous=performanceProfile.tokensPerSecond;
  const speed=previous===null?measured:previous*.65+measured*.35;
  performanceProfile={tier:speed<12?'slow':speed<28?'balanced':'fast',tokensPerSecond:Math.round(speed*10)/10,firstTokenMs:firstMs,samples:performanceProfile.samples+1};
}
const failure=(message,code)=>Object.assign(new Error(message),{code});
const progress=(message,next=stage,detail={})=>{stage=next;self.postMessage({type:'progress',message,stage,...detail});};
async function asset(path){const response=await fetch(new URL(path,siteBase).href,{cache:'no-store'});if(!response.ok)throw failure('Missing website file: '+path+' (HTTP '+response.status+').','asset-missing');return response;}
async function valid(blob,file){if(!(blob instanceof Blob)||blob.size!==file.size)return false;const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());return Array.from(new Uint8Array(hash)).map(b=>b.toString(16).padStart(2,'0')).join('')===file.sha256;}
// The exhibit already verifies/caches its model parts. The SDK's default OPFS
// cache is unavailable in some Safari/private contexts, so its unused URL-model
// manager gets a memory backend. Blob loading never needs persistent OPFS.
function memoryStorage(){
  const files=new Map();return {isSupported:()=>true,read:async key=>files.get(key)||null,write:async(key,stream)=>{files.set(key,await new Response(stream).blob());},getSize:async key=>files.get(key)?.size??-1,list:async()=>[...files].map(([key,blob])=>({key,size:blob.size})),delete:async key=>{files.delete(key);},canWriteAt:()=>false};
}
function usesCompat(){
  const relaxed=WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,15,1,13,0,65,0,253,15,65,0,253,15,253,128,2,11]));
  return !relaxed||(!/Firefox\//.test(navigator.userAgent||'')&&!WebAssembly.Suspending);
}
async function load({forceCPU=false,assets=null,maxThreads=4,enableGPU=true,targetMs=12000}={}){
  if(booting||model?.isModelLoaded())return;booting=true;
  try{
    targetReplyMs=Math.max(5000,Math.min(30000,Number(targetMs)||12000));
    const started=performance.now();progress('Checking the local conversation files…','checking');
    const [{Wllama,CacheManager},manifest]=await Promise.all([import('./runtime/wllama/esm/index.js?v=4.0.0'),assets?Promise.resolve(assets.manifest):asset('runtime/model-manifest.json').then(r=>r.json())]);
    if(!Array.isArray(manifest.model?.parts)||!manifest.model.parts.length)throw failure('The model manifest has no model parts.','manifest-invalid');
    const chunks=[];let loaded=0,cacheHits=assets?.cacheInfo?.hits||0,cache=null,cacheWritable=true;
    const cacheInfo=assets?.cacheInfo?{...assets.cacheInfo,source:'memory'}:{state:'unavailable',cachedParts:0,totalParts:manifest.model.parts.length,hits:0,source:'download'};
    if(!assets)try{if(self.caches){cache=await caches.open('future2048-model-v4-'+manifest.model.sha256);cacheInfo.state='available';}}catch{}
    for(let i=0;i<manifest.model.parts.length;i++){
      const file=manifest.model.parts[i],url=new URL(file.path,siteBase).href;let blob=assets?.chunks?.[i];
      if(blob){if(blob.size!==file.size)throw failure('An in-memory model part is incomplete.','model-incomplete');}
      else{
        if(cache)try{const hit=await cache.match(url);if(hit){const candidate=await hit.blob();if(await valid(candidate,file)){blob=candidate;cacheHits++;cacheInfo.cachedParts++;}else await cache.delete(url);}}catch{}
        if(!blob){
          const response=await asset(file.path),reader=response.body?.getReader();if(!reader)throw failure('Could not read '+file.path+'.','asset-network');
          const pieces=[];let size=0,last=0;
          while(true){const {done,value}=await reader.read();if(done)break;pieces.push(value);size+=value.byteLength;
            if(performance.now()-last>500){last=performance.now();progress('Loading local AI files: '+Math.min(100,Math.round((loaded+size)/manifest.model.size*100))+'%.','download',{loaded:loaded+size,total:manifest.model.size,percent:Math.min(100,Math.round((loaded+size)/manifest.model.size*100))});}
          }
          blob=new Blob(pieces);if(!await valid(blob,file))throw failure('Model data failed its integrity check: '+file.path+'. Re-upload that file.','model-incomplete');
          if(cache&&cacheWritable)try{await cache.put(url,new Response(blob,{headers:{'Content-Type':'application/octet-stream'}}));cacheInfo.cachedParts++;}catch{cacheWritable=false;cacheInfo.state='unavailable';}
        }
      }
      chunks.push(blob);loaded+=blob.size;
      cacheInfo.hits=cacheHits;
      progress('Preparing local AI files: '+Math.round(loaded/manifest.model.size*100)+'%.','download',{loaded,total:manifest.model.size,percent:Math.round(loaded/manifest.model.size*100),cacheHits,cache:{...cacheInfo}});
    }
    if(new TextDecoder().decode(await chunks[0].slice(0,4).arrayBuffer())!=='GGUF')throw failure('The model files are not valid GGUF data.','model-invalid');
    const downloadMs=Math.round(performance.now()-started),compatibility=usesCompat();
    cacheInfo.state=cacheInfo.cachedParts===cacheInfo.totalParts?'complete':cacheInfo.cachedParts?'partial':'unavailable';
    self.postMessage({type:'assets-ready',assets:{manifest,chunks,cacheInfo:{...cacheInfo}},downloadMs,cacheHits});
    const threads=self.crossOriginIsolated&&typeof SharedArrayBuffer==='function'?Math.max(1,Math.min(4,maxThreads,Math.floor((navigator.hardwareConcurrency||2)/2))):1;
    model=new Wllama({default:new URL('runtime/wllama/esm/wasm/wllama.wasm?v=4.0.0',siteBase).href},{cacheManager:new CacheManager([memoryStorage()]),suppressNativeLog:true,logger:{debug(){},log(){},warn:console.warn,error:console.error}});
    // Matching, locally hosted 4.0.0 builds. No CDN or API fallback.
    model.setCompat({wasm:new URL('runtime/wllama-compat/wasm/wllama.wasm?v=4.0.0',siteBase).href});
    progress('Checking graphics acceleration…','adapter',{compatibility,threads,cacheHits});
    let gpu=false;if(!forceCPU&&enableGPU)try{gpu=!!(navigator.gpu&&await navigator.gpu.requestAdapter());}catch{}
    const backend=gpu?'WebGPU':'CPU WASM',t=performance.now();
    const update=()=>progress(stage==='warmup'?'Checking the first local reply…':'Starting local AI in '+(gpu?'graphics mode':threads>1?threads+'-thread CPU mode':'single-thread CPU mode')+'…',stage==='warmup'?'warmup':'initialize',{backend,threads,compatibility,cacheHits});
    update();const heartbeat=setInterval(update,1500);
    try{
      await model.loadModel([new Blob(chunks)],{n_ctx:3072,n_threads:threads,n_gpu_layers:gpu?999:0,rpc_workers:0,n_batch:128,n_ubatch:128,n_parallel:1,warmup:false,cache_idle_slots:false,reasoning:false,seed:2048});
      progress('Checking the model with a short local warm-up…','warmup',{backend,threads,compatibility,cacheHits});
      const warmAt=performance.now();let warmTokens=0,warmFirst=null;
      await model.createChatCompletion({messages:[{role:'user',content:'Say: Ready for a friendly conversation.'}],max_tokens:8,temperature:0,seed:2048,stream:true,onData:chunk=>{if(chunk.choices?.[0]?.delta?.content){warmTokens++;if(warmFirst===null)warmFirst=performance.now()-warmAt;}}});
      observeSpeed(warmTokens,performance.now()-warmAt,warmFirst);
    }catch(error){if(gpu){self.postMessage({type:'retry-cpu'});return;}if(threads>1){self.postMessage({type:'retry-single'});return;}throw error;}
    finally{clearInterval(heartbeat);}
    if(!closing)self.postMessage({type:'ready',backend,threads:model.isMultithread()?threads:1,compatibility,cacheHits,cache:{...cacheInfo},modelName:manifest.model.name,performance:{...performanceProfile},timings:{downloadMs,initializeMs:Math.round(performance.now()-t)}});
  }finally{booting=false;}
}
function completePrefix(text){const ends=[...text.matchAll(/[.!?]["'”’)\]]*(?=\s|$)/g)];const end=ends.at(-1);return end?text.slice(0,end.index+end[0].length).trim():'';}
async function generate(data,current){
  if(current!==revision)return;
  const detailed=/story|complex|detailed/.test(data.lengthReason||''),slow=performanceProfile.tier==='slow';
  const ceiling=slow?(detailed?220:145):420;
  const maxTokens=Math.max(24,Math.min(ceiling,Number(data.maxTokens)||190)),limitSentences=Math.max(1,Math.min(slow&&!detailed?3:8,Number(data.maxSentences)||4)),limitWords=Math.max(12,Math.min(slow&&!detailed?70:180,Number(data.maxWords)||90));
  const wordCount=value=>value.trim().split(/\s+/).filter(Boolean).length;
  abort=new AbortController();const started=performance.now();let text='',lastPreview='',firstMs=null,budgetStop=false,emitted=0;
  const receive=chunk=>{
    if(current!==revision){abort.abort();return;}
    const token=chunk.choices?.[0]?.delta?.content||'';text+=token;if(token)emitted++;
    if(token&&firstMs===null){firstMs=Math.round(performance.now()-started);self.postMessage({type:'thinking',id:data.id,firstMs});}
    const prefix=completePrefix(text);
    if(prefix&&prefix!==lastPreview){lastPreview=prefix;self.postMessage({type:'partial',id:data.id,text:prefix});
      const sentences=(prefix.match(/[.!?]["'”’)\]]*(?=\s|$)/g)||[]).length,words=wordCount(prefix);
      const useful=words>=(detailed?55:28)&&sentences>=(detailed?3:2);
      if(sentences>=limitSentences||words>=limitWords||useful&&performance.now()-started>=targetReplyMs*(detailed?1.6:1)){budgetStop=true;abort.abort();}
    }
  };
  const complete=(messages,tokens)=>model.createChatCompletion({messages,temperature:data.temperature??.5,seed:2048,top_p:.9,top_k:40,penalty_repeat:1.12,penalty_last_n:256,max_tokens:tokens,cache_prompt:true,abortSignal:abort.signal,stream:true,onData:receive});
  const result=()=>{const durationMs=Math.round(performance.now()-started),answer=completePrefix(text)||text;observeSpeed(emitted,durationMs,firstMs);self.postMessage({type:'result',id:data.id,text:answer,durationMs,firstMs,wordCount:wordCount(answer),continuations:0,performance:{...performanceProfile}});};
  try{
    self.postMessage({type:'query-start',id:data.id});
    await complete(data.messages,maxTokens);
    // A complete thought is useful even when short. Never run a second pass just
    // to reach a word minimum: on tablet CPUs that can double the visitor's wait.
    if(current===revision)result();
  }catch(error){if(current===revision){if(budgetStop&&completePrefix(text))result();else self.postMessage({type:'request-error',id:data.id,message:error.message||'The local reply could not finish.'});}}
  finally{abort=null;}
}
async function dispose(){closing=true;revision++;abort?.abort();const previous=model;model=null;try{await previous?.exit();}catch{}self.postMessage({type:'disposed'});self.close();}
self.onmessage=({data})=>{
  if(data.type==='dispose'){void dispose();return;}if(closing)return;
  if(data.type==='load')load(data).catch(error=>{if(!closing)self.postMessage({type:'error',code:error.code||'runtime-init',stage,message:error.message||'Local AI could not start.'});});
  else if(data.type==='clear'){revision++;abort?.abort();}
  else if(data.type==='query'){const current=revision;queue=queue.then(()=>generate(data,current)).catch(error=>self.postMessage({type:'request-error',id:data.id,message:error.message}));}
};
