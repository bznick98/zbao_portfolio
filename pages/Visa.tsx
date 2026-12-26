import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CalendarPlus, Copy } from 'lucide-react';
import {
  addResult, bookmarklet, CEAC_URL, cleanDetails, daysBetween, explain, localDay, mask, parseResult, reminderFile, RESULT_HASH,
} from '../lib/visa.mjs';
import './visa.css';

type Details = { location: string; caseNumber: string; passport: string; surname: string };
type Entry = {
  status: string; caseNumber: string; created: string; updated: string; message: string;
  firstSeen: string; lastSeen: string; checks: number;
};
type Saved = { details: Details | null; history: Entry[] };

const STORE = 'zbao-visa-v1';
const EMPTY: Details = { location: 'CHINA, BEIJING', caseNumber: '', passport: '', surname: '' };
const POSTS = [
  'CHINA, BEIJING', 'CHINA, GUANGZHOU', 'CHINA, SHANGHAI', 'CHINA, SHENYANG', 'HONG KONG', 'TAIWAN, TAIPEI',
  'CANADA, TORONTO', 'CANADA, VANCOUVER', 'JAPAN, TOKYO', 'KOREA, SEOUL', 'SINGAPORE', 'UNITED KINGDOM, LONDON',
];

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '');
    return { details: saved.details ?? null, history: Array.isArray(saved.history) ? saved.history : [] };
  } catch { return { details: null, history: [] }; }
}
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Visa() {
  const [saved, setSaved] = useState<Saved>(load);
  const current = useRef(saved);
  const [draft, setDraft] = useState<Details>(saved.details ?? EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Details, string>>>({});
  const [editing, setEditing] = useState(!saved.details);
  const [pasted, setPasted] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [remindAt, setRemindAt] = useState('09:00');
  const helperLink = useRef<HTMLAnchorElement>(null);
  const { details, history } = saved;
  const latest = history[0];
  const [today, setToday] = useState(() => localDay(new Date()));
  const checkedToday = !!latest && localDay(new Date(latest.lastSeen)) === today;

  const store = useCallback((next: Saved) => {
    current.current = next;
    setSaved(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); }
    catch { setNotice({ ok: false, text: '浏览器不允许保存数据，关闭页面后记录会丢失。' }); }
  }, []);

  const record = useCallback((text: string) => {
    const { details: mine, history: past } = current.current;
    const result = parseResult(text);
    if (!mine) return setNotice({ ok: false, text: '请先保存签证信息，再记录结果。' }), false;
    if (!result) return setNotice({ ok: false, text: '没有找到查询结果。请在 CEAC 显示状态之后，复制整页文字再粘贴。' }), false;
    if (result.caseNumber !== mine.caseNumber) return setNotice({ ok: false, text: '结果里的申请编号和你保存的不一致，没有记录。' }), false;
    const changed = past[0] && (past[0].status !== result.status || past[0].updated !== result.updated);
    setToday(localDay(new Date()));
    store({ details: mine, history: addResult(past, result) });
    setNotice({ ok: true, text: changed ? `状态有更新：${result.status}` : `已记录：${result.status}` });
    return true;
  }, [store]);

  // A tab left open overnight should ask for the new day's check when it is looked at again.
  useEffect(() => {
    const refresh = () => setToday(localDay(new Date()));
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, []);

  // The bookmark returns here with the result in the hash, which browsers never send to a server.
  useEffect(() => {
    const receive = () => {
      if (!window.location.hash.startsWith(RESULT_HASH)) return;
      const encoded = window.location.hash.slice(RESULT_HASH.length);
      window.history.replaceState(null, '', '#visa');
      let text = '';
      try { text = decodeURIComponent(encoded); } catch { /* A damaged link holds no result. */ }
      record(text);
    };
    receive();
    window.addEventListener('hashchange', receive);
    return () => window.removeEventListener('hashchange', receive);
  }, [record]);

  // React refuses javascript: links, so the bookmark's address is set on the element itself.
  useEffect(() => {
    if (details) helperLink.current?.setAttribute('href', bookmarklet(details, window.location.origin));
  }, [details, editing]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const { details: next, errors: found } = cleanDetails(draft);
    setErrors(found);
    if (Object.keys(found).length) return;
    const sameCase = !details || details.caseNumber === next.caseNumber;
    if (!sameCase && history.length && !window.confirm('换成新的申请编号会清空现有的状态记录，继续吗？')) return;
    store({ details: next, history: sameCase ? history : [] });
    setDraft(next);
    setEditing(false);
    setNotice(null);
  };
  const erase = () => {
    if (!window.confirm('删除这台设备上保存的签证信息和全部状态记录？')) return;
    localStorage.removeItem(STORE);
    current.current = { details: null, history: [] };
    setSaved(current.current);
    setDraft(EMPTY); setEditing(true); setNotice(null);
  };
  const copy = async (label: string, value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice({ ok: true, text: `已复制${label}` }); }
    catch { setNotice({ ok: false, text: '浏览器不允许复制，请手动输入。' }); }
  };
  const remind = () => {
    const url = URL.createObjectURL(new Blob([reminderFile(remindAt, window.location.origin)], { type: 'text/calendar' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: 'visa-reminder.ics' });
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const field = (key: keyof Details, label: string, hint: string, extra = {}) => (
    <div className="visa-field">
      <label htmlFor={`visa-${key}`}>{label}</label>
      <input id={`visa-${key}`} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })}
        autoComplete="off" autoCapitalize="characters" spellCheck={false}
        aria-invalid={!!errors[key]} aria-describedby={`visa-${key}-hint`} {...extra} />
      <p id={`visa-${key}-hint`} className={errors[key] ? 'visa-error' : 'visa-hint'}>{errors[key] ?? hint}</p>
    </div>
  );

  return (
    <div className="writing-page visa-page" lang="zh-CN">
      <h1 className="portfolio-title" lang="en">Visa</h1>

      {details && !editing && <section className="visa-status" aria-label="当前状态">
        {latest ? <>
          <p className="visa-check-state" data-done={checkedToday}>{checkedToday ? '今天已查' : '今天还没查'}<span>上次查询 {time(latest.lastSeen)}</span></p>
          <p className="visa-current" data-tone={explain(latest.status).tone} lang="en">{latest.status}</p>
          <p className="visa-meaning">{explain(latest.status).text}</p>
          <dl className="visa-facts">
            {latest.updated && <div><dt>CEAC 最后更新</dt><dd>{latest.updated}<span>{daysBetween(latest.updated, today)} 天前</span></dd></div>}
            {latest.created && <div><dt>案件创建</dt><dd>{latest.created}<span>{daysBetween(latest.created, today)} 天前</span></dd></div>}
            <div><dt>申请编号</dt><dd>{mask(details.caseNumber)}</dd></div>
          </dl>
        </> : <>
          <p className="visa-check-state">今天还没查</p>
          <p className="visa-meaning">信息已保存。完成下面的第一次查询后，这里会显示你的签证状态。</p>
        </>}
      </section>}

      <p className="visa-notice" role="status" data-ok={notice?.ok}>{notice?.text}</p>

      {editing && <form className="visa-form" onSubmit={save} noValidate>
        <h2>签证信息</h2>
        <p className="visa-lead">信息只保存在这台设备的浏览器里，不会上传到本网站。适用于非移民签证（B1/B2、F、J、H、L 等）。</p>
        <div className="visa-fields">
          {field('location', '面签地点', '按 CEAC 的英文写法，可以从列表里选', { list: 'visa-posts' })}
          <datalist id="visa-posts">{POSTS.map(post => <option key={post} value={post} />)}</datalist>
          {field('caseNumber', 'DS-160 申请编号', '确认页上的编号，以 AA 开头')}
          {field('passport', '护照号', '填 DS-160 时用的护照')}
          {field('surname', '姓氏拼音', 'CEAC 只核对前 5 个字母')}
        </div>
        <div className="visa-actions">
          <button className="visa-primary" type="submit">保存信息</button>
          {details && <button type="button" onClick={() => { setDraft(details); setErrors({}); setEditing(false); }}>取消</button>}
        </div>
        <h3 className="visa-how-title">保存后怎么追踪</h3>
        <ol className="visa-how">
          <li>信息只需填一次，以后打开这个页面都在。</li>
          <li>每天从这里打开 CEAC 查一次。验证码要你自己输入，所以页面不会自动查询。</li>
          <li>结果会加入状态记录。和上次不同时，页面会标出更新并新增一条。</li>
        </ol>
      </form>}

      {details && !editing && <>
        <section className="visa-section">
          <h2>{checkedToday ? '再查一次' : '查询今天的状态'}</h2>
          <p className="visa-lead">状态不会自动更新，因为 CEAC 要求本人输入验证码。每天在官网查一次并把结果带回来，它会加入下面的状态记录，和上次不同时页面会标出更新。</p>
          <div className="visa-actions">
            <a className="visa-primary" href={CEAC_URL} target="_blank" rel="noopener noreferrer">打开 CEAC 查询 <ArrowUpRight size={18} aria-hidden="true" /></a>
          </div>
          <div className="visa-ways">
            <div>
              <h3>电脑：用书签</h3>
              <p>把这个书签拖到浏览器的书签栏，只需一次：</p>
              <p><a ref={helperLink} className="visa-bookmark" onClick={event => { event.preventDefault(); setNotice({ ok: false, text: '请把它拖到书签栏，然后在 CEAC 页面上点击。' }); }}>美签查询</a></p>
              <p>在 CEAC 页面点一下书签，会填好信息。输入验证码并提交，看到状态后再点一下，结果就会记录到这里。</p>
              <p className="visa-hint">书签里包含你的申请编号和护照号。如果书签会同步到别人也能用的设备，请改用复制粘贴。</p>
            </div>
            <div>
              <h3>手机：复制粘贴</h3>
              <p>复制信息，填到 CEAC 页面：</p>
              <div className="visa-copies">
                {([['申请编号', details.caseNumber], ['护照号', details.passport], ['姓氏', details.surname]] as const).map(([label, value]) =>
                  <button key={label} type="button" onClick={() => copy(label, value)}><Copy size={15} aria-hidden="true" /> {label}</button>)}
              </div>
              <label htmlFor="visa-paste">看到状态后，全选并复制整页文字，粘贴到这里：</label>
              <textarea id="visa-paste" rows={4} value={pasted} onChange={event => setPasted(event.target.value)} />
              <button type="button" disabled={!pasted.trim()} onClick={() => { if (record(pasted)) setPasted(''); }}>记录结果</button>
            </div>
          </div>
        </section>

        {history.length > 0 && <section className="visa-section">
          <h2>状态记录</h2>
          <ol className="visa-history">
            {history.map(entry => <li key={entry.firstSeen}>
              <p className="visa-history-status" lang="en">{entry.status}</p>
              <div>
                <p>{entry.updated ? `CEAC 更新于 ${entry.updated}` : 'CEAC 没有显示更新日期'}</p>
                <p className="visa-hint">{time(entry.firstSeen)} 首次看到，共查询 {entry.checks} 次</p>
                {entry.message && <details><summary>CEAC 原文</summary><p lang="en">{entry.message}</p></details>}
              </div>
            </li>)}
          </ol>
        </section>}

        <section className="visa-section">
          <h2>每日提醒</h2>
          <p className="visa-lead">下载日历文件并打开，手机或电脑的日历每天会提醒你，并附上这个页面的链接。</p>
          <div className="visa-actions">
            <label htmlFor="visa-time">每天</label>
            <input id="visa-time" type="time" required value={remindAt} onChange={event => event.target.value && setRemindAt(event.target.value)} />
            <button type="button" onClick={remind}><CalendarPlus size={17} aria-hidden="true" /> 添加到日历</button>
          </div>
        </section>

        <section className="visa-section visa-manage">
          <button type="button" onClick={() => setEditing(true)}>修改签证信息</button>
          <button type="button" onClick={erase}>删除全部数据</button>
        </section>
      </>}
    </div>
  );
}
