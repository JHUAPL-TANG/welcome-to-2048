import * as pdfjs from './pdfjs/pdf.min.mjs';
pdfjs.GlobalWorkerOptions.workerSrc=new URL('./pdfjs/pdf.worker.min.mjs',import.meta.url).href;
const $=id=>document.getElementById(id);
// Compact PDF.js bundle for these three supplied publications.
// Embedded fonts cover all pages; retain the color and JPEG 2000 decoders.
const documents={'future-world-sprint-primer':{title:'Future World Sprint Primer',pdf:'future-world-sprint-primer.pdf'},'first-signal':{title:'First Signal',pdf:'first-signal.pdf'},'new-dai-2048-magazine':{title:'New DAi 2048',pdf:'new-dai-2048-magazine.pdf'}};
const id=new URLSearchParams(location.search).get('document'),doc=documents[id];
let pdf=null,loadingTask=null,pageNumber=1,zoom=1,fit='page',revision=0,task=null,resizeTimer=0;
if(window.parent!==window)document.body.dataset.embedded='true';
async function render(){
  if(!pdf)return;const token=++revision;task?.cancel();task=null;
  $('readerStatus').textContent='Opening page '+pageNumber+'…';
  $('previousPage').disabled=pageNumber<=1;$('nextPage').disabled=pageNumber>=pdf.numPages;$('pageSelect').value=String(pageNumber);
  try{
    const page=await pdf.getPage(pageNumber);if(token!==revision)return;
    const base=page.getViewport({scale:1}),area=$('readerMain');
    const availableWidth=Math.max(120,area.clientWidth-32),availableHeight=Math.max(140,area.clientHeight-68);
    const natural=fit==='width'?availableWidth/base.width:Math.min(availableWidth/base.width,availableHeight/base.height);
    // Keep a zoomed page crisp without allocating unbounded kiosk-sized canvases.
    const scale=natural*zoom,pixelRatio=Math.min(devicePixelRatio||1,2,Math.sqrt(14000000/(base.width*base.height*scale*scale)));
    const viewport=page.getViewport({scale:scale*pixelRatio}),canvas=$('pageCanvas');
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);canvas.style.width=Math.ceil(base.width*scale)+'px';canvas.style.height=Math.ceil(base.height*scale)+'px';
    canvas.setAttribute('aria-label',doc.title+', page '+pageNumber+' of '+pdf.numPages);
    $('pageFigure').hidden=false;task=page.render({canvasContext:canvas.getContext('2d'),viewport});await task.promise;
    if(token!==revision)return;
    $('pageCaption').textContent=doc.title+' · '+pageNumber+' / '+pdf.numPages;
    $('zoomValue').textContent=Math.round(zoom*100)+'%';$('readerStatus').textContent='Page '+pageNumber+' of '+pdf.numPages;
    $('readerMain').dataset.renderedPage=String(pageNumber);
  }catch(error){if(token===revision&&error.name!=='RenderingCancelledException'){$('readerStatus').textContent='This page could not be displayed. You can still download the original PDF.';console.warn('PDF page could not render:',error.message);}}
}
function changePage(next){pageNumber=Math.max(1,Math.min(pdf?.numPages||1,next));zoom=1;$('readerMain').scrollTo(0,0);void render();}
$('previousPage').addEventListener('click',()=>changePage(pageNumber-1));$('nextPage').addEventListener('click',()=>changePage(pageNumber+1));$('pageSelect').addEventListener('change',e=>changePage(Number(e.target.value)));
$('zoomOut').addEventListener('click',()=>{zoom=Math.max(.5,zoom-.25);void render();});$('zoomIn').addEventListener('click',()=>{zoom=Math.min(3,zoom+.25);void render();});
$('fitPage').addEventListener('click',()=>{fit='page';zoom=1;void render();});$('fitWidth').addEventListener('click',()=>{fit='width';zoom=1;void render();});
$('closeReader').addEventListener('click',()=>{if(window.parent!==window)window.parent.postMessage({type:'close-publication'},location.origin);else location.href='../../#/about';});
$('readerMain').addEventListener('keydown',e=>{if(e.key==='ArrowRight'){e.preventDefault();changePage(pageNumber+1);}if(e.key==='ArrowLeft'){e.preventDefault();changePage(pageNumber-1);}});
window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>void render(),150);});
window.addEventListener('pagehide',()=>{revision++;task?.cancel();void loadingTask?.destroy();});
if(!doc){$('documentTitle').textContent='Publication not found';$('readerStatus').textContent='Return to About the Event and choose a cover.';}
else{
  document.title=doc.title;$('documentTitle').textContent=doc.title;$('downloadPdf').href=doc.pdf;$('downloadPdf').hidden=false;
  try{
    loadingTask=pdfjs.getDocument({url:doc.pdf,useWorkerFetch:true,wasmUrl:new URL('./pdfjs/',import.meta.url).href,isEvalSupported:false});pdf=await loadingTask.promise;
    $('pageSelect').innerHTML=Array.from({length:pdf.numPages},(_,i)=>'<option value="'+(i+1)+'">'+(i+1)+'</option>').join('');$('pageSelect').disabled=false;$('pageCount').textContent='/ '+pdf.numPages;await render();
  }catch(error){$('readerStatus').textContent='The PDF could not be opened. Download the original using the link above.';console.warn('PDF could not load:',error.message);}
}
