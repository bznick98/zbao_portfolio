import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {addResult,bookmarklet,ceacDate,cleanDetails,parseResult,reminderFile} from '../lib/visa.mjs';

const page = (status,updated) => `U.S. Department of State\nNONIMMIGRANT VISA APPLICATION\n\n${status}\n\nApplication ID or Case Number: AA00TEST01\nCase Created:\t25-Nov-2026\nCase Last Updated:\t${updated}\n\nYour visa case is being processed. Please follow the instructions.\n\nVisa Application Type\nNONIMMIGRANT VISA (NIV)`;

test('a CEAC result page is read and a form without a result is not',()=>{
 assert.deepEqual(parseResult(page('Administrative Processing','30-Nov-2026')),{status:'Administrative Processing',caseNumber:'AA00TEST01',created:'2026-11-25',updated:'2026-11-30',message:'Your visa case is being processed. Please follow the instructions.'});
 assert.equal(parseResult('Visa Application Type\nNONIMMIGRANT VISA (NIV)\nApplication ID or Case Number'),null);
 assert.equal(parseResult(''),null);
 assert.equal(ceacDate('01-Xyz-2026'),'');
});
test('daily checks extend an entry and only a change adds one',()=>{
 const refused=parseResult(page('Refused','30-Nov-2026')),issued=parseResult(page('Issued','20-Dec-2026'));
 let h=addResult([],refused,new Date('2026-12-01T10:00:00Z'));
 h=addResult(h,refused,new Date('2026-12-02T10:00:00Z'));
 assert.equal(h.length,1);assert.equal(h[0].checks,2);assert.equal(h[0].firstSeen,'2026-12-01T10:00:00.000Z');
 h=addResult(h,issued,new Date('2026-12-20T10:00:00Z'));
 assert.deepEqual(h.map(e=>e.status),['Issued','Refused']);
});
test('details are normalised and checked',()=>{
 const {details,errors}=cleanDetails({location:'china, beijing',caseNumber:' aa00test01 ',passport:'e12345678',surname:'Zhangsun'});
 assert.deepEqual(errors,{});
 assert.deepEqual(details,{location:'CHINA, BEIJING',caseNumber:'AA00TEST01',passport:'E12345678',surname:'ZHANG'});
 assert.deepEqual(Object.keys(cleanDetails({}).errors),['location','caseNumber','passport','surname']);
});
test('the bookmark is valid code and leaves other sites for the Visa page',()=>{
 const code=decodeURIComponent(bookmarklet({location:'CHINA, BEIJING',surname:"O'A"},'https://www.zbao.art').slice('javascript:'.length));
 const location={hostname:'example.com',href:''};
 vm.runInNewContext(code,{location});
 assert.equal(location.href,'https://www.zbao.art/#visa');
});
test('the reminder repeats daily at the chosen local time',()=>{
 const file=reminderFile('08:30','https://www.zbao.art',new Date(2026,11,26,7));
 assert.match(file,/DTSTART:20261226T083000\r\n/);assert.match(file,/RRULE:FREQ=DAILY/);
});
