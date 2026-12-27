import fs from 'node:fs'
import path from 'node:path'
const [cmd,...args]=process.argv.slice(2)
const out=s=>process.stdout.write(s)
if(cmd==='xlsx'){
 const {default:read}=await import('read-excel-file/node')
 const sheets=await read(args[0]),names=[]
 for(let {data} of sheets)for(let j=0;j<data.length;j++){
  let col=data[j].findIndex(v=>String(v).trim()==='姓名')
  if(col>=0){names.push(...data.slice(j+1,data.findIndex((r,k)=>k>j&&r.some(v=>v==='合计'))>0?data.findIndex((r,k)=>k>j&&r.some(v=>v==='合计')):undefined).map(r=>r[col]).filter(v=>typeof v==='string'));break}
 }
 out(JSON.stringify(names))
}else if(cmd==='tesseract'){
 let {createWorker}=await import('tesseract.js')
 let worker=await createWorker(['chi_sim','eng'],1,{langPath:path.join(import.meta.dirname,'lang'),cacheMethod:'none'})
 await worker.setParameters({tessedit_pageseg_mode:args.at(-1)})
 out((await worker.recognize(fs.readFileSync(0))).data.text)
 await worker.terminate()
}else{
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
 let file=cmd==='pdfinfo'?args[0]:args.at(-2)
 let pdf=await getDocument({data:new Uint8Array(fs.readFileSync(file==='-'?0:file)),verbosity:0,cMapUrl:path.join(import.meta.dirname,"node_modules/pdfjs-dist/cmaps")+path.sep,cMapPacked:true,isEvalSupported:false,useSystemFonts:true,standardFontDataUrl:path.join(import.meta.dirname,'node_modules/pdfjs-dist/standard_fonts')+path.sep}).promise
 if(cmd==='pdfinfo')out('Pages: '+pdf.numPages)
 else for(let n=1;n<=Math.min(pdf.numPages,cmd==='pdftoppm'?3:30);n++){
  let page=await pdf.getPage(n)
  if(cmd==='pdftoppm'){
   const {createCanvas}=await import('@napi-rs/canvas')
   let v=page.getViewport({scale:Math.min(2.6,2800/Math.max(...page.view.slice(2)))}),canvas=createCanvas(Math.ceil(v.width),Math.ceil(v.height))
   await page.render({canvasContext:canvas.getContext('2d'),viewport:v}).promise
   fs.writeFileSync(args.at(-1)+'-'+n+'.png',canvas.toBuffer('image/png'))
  }else{
   let items=(await page.getTextContent()).items.filter(i=>i.str?.trim()).sort((a,b)=>b.transform[5]-a.transform[5]),lines=[]
   for(let i of items){
    let row=lines.at(-1)
    if(!row||row[0].transform[5]-i.transform[5]>Math.max(2,i.height*.45))lines.push([i]);else row.push(i)
   }
   for(let row of lines){
    let end=-Infinity,line=''
    for(let i of row.sort((a,b)=>a.transform[4]-b.transform[4])){
     if(i.transform[4]-end>i.height*.25)line+=' '
     line+=i.str.trim();end=i.transform[4]+i.width
    }
    out(line.trim().normalize('NFKC')+'\n')
   }
  }
 }
 await pdf.cleanup()
}
