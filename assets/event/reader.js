(function(){
  'use strict';
  const $=id=>document.getElementById(id),status=$('readerStatus');
  let publication=null,page=0,zoom=1;
  function show(){
    const current=publication.pages[page];$('pageFigure').hidden=false;
    status.textContent='Opening page '+(page+1)+'…';
    $('pageImage').alt=publication.title+', page '+(page+1);$('pageImage').src=current.image;
    $('pageCaption').textContent=publication.title+' · Page '+(page+1)+' of '+publication.pages.length;
    $('pageSelect').value=String(page);$('previousPage').disabled=page===0;$('nextPage').disabled=page===publication.pages.length-1;
    $('pageText').hidden=!current.text;$('pageText').open=false;$('pageText').querySelector('div').textContent=current.text||'';
    window.scrollTo({top:0,behavior:'instant'});
  }
  function scale(value){
    zoom=Math.max(.5,Math.min(3,value));$('pageFigure').style.setProperty('--page-width',Math.round($('readerMain').clientWidth*zoom-32)+'px');$('zoomValue').textContent=Math.round(zoom*100)+'%';
    $('zoomOut').disabled=zoom<=.5;$('zoomIn').disabled=zoom>=3;
  }
  $('pageImage').addEventListener('load',()=>{status.textContent='Page '+(page+1)+' of '+publication.pages.length;});
  $('pageImage').addEventListener('error',()=>{status.textContent='This page could not load. Try another page or use Download PDF.';});
  $('previousPage').addEventListener('click',()=>{if(page>0){page--;show();}});
  $('nextPage').addEventListener('click',()=>{if(page<publication.pages.length-1){page++;show();}});
  $('pageSelect').addEventListener('change',e=>{page=Number(e.target.value);show();});
  $('zoomIn').addEventListener('click',()=>scale(zoom+.25));$('zoomOut').addEventListener('click',()=>scale(zoom-.25));$('fitPage').addEventListener('click',()=>scale(1));
  $('closeReader').addEventListener('click',()=>{window.close();status.textContent='Close this browser tab to return to the world.';});
  document.addEventListener('keydown',e=>{if(!publication||e.target.matches('select,button,a,input'))return;if(e.key==='ArrowRight')$('nextPage').click();else if(e.key==='ArrowLeft')$('previousPage').click();});
  window.addEventListener('resize',()=>scale(zoom));
  async function load(){
    try{
      const response=await fetch('publications.json');if(!response.ok)throw Error('Missing publication list');
      const publications=await response.json(),id=new URLSearchParams(location.search).get('document');publication=publications[id];
      if(!publication)throw Error('Choose a publication from About the Event.');
      document.title=publication.title+' | Future World 2048';$('documentTitle').textContent=publication.title;
      $('pageSelect').replaceChildren(...publication.pages.map((_,i)=>{const option=document.createElement('option');option.value=String(i);option.textContent=String(i+1);return option;}));
      $('pageSelect').disabled=false;$('pageCount').textContent='of '+publication.pages.length;
      $('downloadPdf').href=publication.pdf;$('downloadPdf').hidden=false;scale(1);show();
    }catch(error){$('documentTitle').textContent='Publication unavailable';status.textContent=error.message||'Please return to About the Event and try again.';}
  }
  load();
})();
