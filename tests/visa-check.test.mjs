import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkCase,handleCheck} from '../server/visa-check.mjs';
import {readCaptcha} from '../server/captcha/read.mjs';
import {fakeRedis} from './fake-redis.mjs';

const details={location:'CHINA, BEIJING',caseNumber:'AA00TEST01',passport:'E12345678',surname:'ZHANG'};
const id='ctl00_ContentPlaceHolder1_ucApplicationStatusView_';
const form=`<form><input type="hidden" name="__VIEWSTATE" value="a+b/c=="><input type="hidden" name="LBD_VCID_c_status_ctl00_contentplaceholder1_defaultcaptcha" value="vcid">
 <select id="Location_Dropdown"><option value=""></option><option value="BEJ">CHINA, BEIJING</option></select>
 <img id="c_status_ctl00_contentplaceholder1_defaultcaptcha_CaptchaImage" src="/CEACStatTracker/BotDetectCaptcha.ashx?get=image&amp;t=1"></form>`;
const result=`1|#||4|900|updatePanel|x|<div><span id="${id}lblStatus">Administrative Processing</span><span id="${id}lblCaseNo">AA00TEST01</span>
 <span id="${id}lblSubmitDate">25-Nov-2026</span><span id="${id}lblStatusDate">30-Nov-2026</span><span id="${id}lblMessage">Your case is <b>open</b> &amp; waiting.</span></div>|`;
const error=message=>`<div id="ctl00_ContentPlaceHolder1_ValidationSummary1">${message}</div>`;

// A stand-in for CEAC. The real site is never contacted.
function ceac(answers) {
 const posts=[],images=[];
 const request=async(url,{method,body,headers})=>{
  if(method==='POST'){posts.push({body,cookie:headers.Cookie});return new Response(answers.shift());}
  if(url.pathname.endsWith('.ashx')){images.push(url.href);return new Response('image');}
  return new Response(form,{headers:{'Set-Cookie':'ASP.NET_SessionId=abc; path=/; HttpOnly'}});
 };
 return {request,posts,images};
}
const response=()=>({headers:{},setHeader(k,v){this.headers[k]=v;},status(c){this.code=c;return this;},json(d){this.data=d;return this;}});
const post=(body,ip='1.1.1.1')=>({method:'POST',headers:{'content-type':'application/json','x-real-ip':ip},body:JSON.stringify(body)});

test('a misread CAPTCHA is tried again and the status comes back',async()=>{
 const site=ceac([error('The code entered does not match the code displayed on the page.'),result]);
 const codes=['WRONG','RIGHT'];
 assert.deepEqual(await checkCase(details,{request:site.request,readCaptcha:async()=>codes.shift()}),
  {status:'Administrative Processing',caseNumber:'AA00TEST01',created:'2026-11-25',updated:'2026-11-30',message:'Your case is open & waiting.'});
 assert.equal(site.images[0],'https://ceac.state.gov/CEACStatTracker/BotDetectCaptcha.ashx?get=image&t=1');
 const {body,cookie}=site.posts[1];
 assert.equal(cookie,'ASP.NET_SessionId=abc');
 assert.equal(body.get('__VIEWSTATE'),'a+b/c==');
 assert.equal(body.get('ctl00$ContentPlaceHolder1$Location_Dropdown'),'BEJ');
 assert.equal(body.get('ctl00$ContentPlaceHolder1$Captcha'),'RIGHT');
});
test('wrong details and a wrong case stop at once, and unread CAPTCHAs stop after three',async()=>{
 const run=answers=>{const site=ceac(answers);return [site,checkCase(details,{request:site.request,readCaptcha:async()=>'AAAAA'})];};
 const [site,wrong]=run([error('Your search did not return any data. Check your Application ID, passport and surname.')]);
 await assert.rejects(wrong,{code:'details'});assert.equal(site.posts.length,1);
 await assert.rejects(run([result.replace('AA00TEST01','AA00OTHER1')])[1],{code:'details'});
 const [stubborn,unread]=run(['','','']);
 await assert.rejects(unread,{code:'unread'});assert.equal(stubborn.posts.length,3);
});
test('only valid requests from this site are looked up, six an hour',async()=>{
 let calls=0;const redis=fakeRedis(),check=async given=>{calls++;assert.deepEqual(given,details);return {status:'Issued'};};
 const send=async req=>{const res=response();await handleCheck(req,res,{redis,check});return res;};
 assert.equal((await send({method:'GET',headers:{}})).code,405);
 assert.equal((await send({...post(details),headers:{'content-type':'application/json','sec-fetch-site':'cross-site'}})).code,403);
 assert.equal((await send(post({...details,passport:''}))).data.error,'details');
 assert.equal((await send({...post(details),body:'{'})).code,400);
 for(let i=0;i<6;i++)assert.equal((await send(post({...details,surname:'zhangsun'}))).code,200);
 assert.equal((await send(post(details))).code,429);
 assert.equal(calls,6);
});
test('a block is reported and CEAC is left alone for a while',async()=>{
 let requests=0;
 const check=given=>checkCase(given,{request:async()=>{requests++;return new Response('Attention Required! | Cloudflare',{status:403});},readCaptcha});
 for(const ip of ['2.2.2.2','3.3.3.3']){
  const res=response();await handleCheck(post(details,ip),res,{redis:null,check});
  assert.equal(res.code,503);assert.equal(res.data.error,'blocked');
 }
 assert.equal(requests,1);
});
test('the CAPTCHA model runs and reads an image as the original does',async()=>{
 assert.equal(await readCaptcha(readFileSync(new URL('./fixtures/captcha.jpg',import.meta.url))),'HB8CD');
});
