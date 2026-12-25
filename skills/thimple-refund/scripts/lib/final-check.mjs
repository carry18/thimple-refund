export function finalChecks(report, retries) {
  const uploads = report.filter(r=>r.阶段==='上传');
  const first = report.filter(r=>r.阶段==='核对');
  const files = new Set([...uploads,...first].map(r=>r.file));
  return [...files].map(file=>{
    const initial=first.find(r=>r.file===file);
    const upload=uploads.find(r=>r.file===file);
    const no=upload?.invoiceNo || initial?.detail?.find(d=>d.字段==='发票号')?.PDF;
    const retry=initial?.ok===false && file ? retries?.findLast(r=>r.file===file && (!no || !r.invoiceNo || no===r.invoiceNo)) : null;
    return {file,no,initial,retry,result:retry||initial,upload};
  });
}
