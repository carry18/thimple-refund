// Waits never replay an action. Only retryLookup may repeat a read-only query.
export class LookupPending extends Error {}
const delay=Number(process.env.WSBX_ACTION_MS??220);
export const actionMs=Number.isFinite(delay)?Math.min(2000,Math.max(120,delay)):220;
export async function actionBuffer(page,minimum=0,{timeout=12000}={}){
  await page.waitForTimeout(Math.max(minimum,actionMs));
  const until=Date.now()+timeout;
  const loading=page.locator('.el-loading-mask:visible,[aria-busy="true"]:visible');
  while(Date.now()<until){
    if(!await loading.count()){
      await page.waitForTimeout(100);
      if(!await loading.count())return;
    }
    await page.waitForTimeout(110);
  }
  throw new LookupPending('页面加载未结束，停止后续动作');
}
export async function stableRead(page,read,{timeout=3600,quiet=480,interval=140}={}){
  let last, since, count=0,reason='数据仍在变化';
  const until=Date.now()+timeout;
  while(Date.now()<until){
    try{
      const value=await read();
      const key=JSON.stringify(value);
      if(key!==last){last=key;since=Date.now();count=1;reason='数据仍在变化';}
      else if(++count>=3&&Date.now()-since>=quiet)return value;
    }catch(e){
      if(!(e instanceof LookupPending))throw e;
      last=undefined;count=0;reason=e.message;
    }
    await page.waitForTimeout(interval);
  }
  throw new LookupPending(reason);
}
export async function retryLookup(page,query){
  const reasons=[];
  for(let attempt=1;attempt<=3;attempt++){
    try{return {value:await query(),attempts:attempt,reasons};}
    catch(e){
      if(!(e instanceof LookupPending))throw e;
      reasons.push(e.message);
      if(attempt===3)throw Error('三次只读检索均未稳定，禁止新增或自动选择：'+e.message);
      await page.waitForTimeout(400*attempt);
    }
  }
}
