import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, CalendarPlus, Copy } from 'lucide-react';
import {
  addResult, bookmarklet, CEAC_URL, cleanDetails, daysBetween, explain, localDay, mask, parseResult, reminderFile, RESULT_HASH,
} from '../lib/visa.mjs';
import { callStore, caseMark, deriveAccess, mergeHistory, normaliseWords, randomWords, seal, storeEnabled, unseal } from '../lib/visa-cloud.mjs';
import './visa.css';

type Details = { location: string; caseNumber: string; passport: string; surname: string };
type Entry = {
  status: string; caseNumber: string; created: string; updated: string; message: string;
  firstSeen: string; lastSeen: string; checks: number;
};
// `words` open the encrypted cloud copy. `mask` identifies its case. `localOnly` is set when the visitor deletes the copy.
type Saved = { details: Details | null; history: Entry[]; words: string; mask: string; localOnly: boolean };

const STORE = 'zbao-visa-v1';
const BLANK: Saved = { details: null, history: [], words: '', mask: '', localOnly: false };
const EMPTY: Details = { location: 'CHINA, BEIJING', caseNumber: '', passport: '', surname: '' };
const POSTS = [
  'CHINA, BEIJING', 'CHINA, GUANGZHOU', 'CHINA, SHANGHAI', 'CHINA, SHENYANG', 'HONG KONG', 'TAIWAN, TAIPEI',
  'CANADA, TORONTO', 'CANADA, VANCOUVER', 'JAPAN, TOKYO', 'KOREA, SEOUL', 'SINGAPORE', 'UNITED KINGDOM, LONDON',
];

function load(): Saved {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) ?? '');
    return { ...BLANK, mask: saved.details ? mask(saved.details.caseNumber) : '', ...saved, history: Array.isArray(saved.history) ? saved.history : [] };
  } catch { return BLANK; }
}
const time = (iso: string) => new Date(iso).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function Visa() {
  const [saved, setSaved] = useState<Saved>(load);
  const current = useRef(saved);
  const [draft, setDraft] = useState<Details>(saved.details ?? EMPTY);
  const [errors, setErrors] = useState<Partial<Record<keyof Details, string>>>({});
  const [editing, setEditing] = useState(!saved.details && !saved.words);
  const [pasted, setPasted] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [remindAt, setRemindAt] = useState('09:00');
  const helperLink = useRef<HTMLAnchorElement>(null);
  const { details, history, words } = saved;
  const latest = history[0];
  const [today, setToday] = useState(() => localDay(new Date()));
  const checkedToday = !!latest && localDay(new Date(latest.lastSeen)) === today;

  const issued = !!latest && explain(latest.status).tone === 'good';
  const [keepChecking, setKeepChecking] = useState(false);
  const [cloud, setCloud] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typedWords, setTypedWords] = useState('');
  // The server already holds a record for this application, opened by words this device doesn't have.
  const [duplicate, setDuplicate] = useState(false);
  const lookup = useRef<HTMLHeadingElement>(null);
  const [startLookup, setStartLookup] = useState(false);

  const store = useCallback((next: Saved) => {
    current.current = next;
    setSaved(next);
    try { localStorage.setItem(STORE, JSON.stringify(next)); }
    catch { setNotice({ ok: false, text: '浏览器不允许保存数据，关闭页面后记录会丢失。' }); }
  }, []);

  // Cloud updates run one at a time. Each reads the copy, joins it with this device's history and writes it back.
  const queue = useRef(Promise.resolve());
  const sync = useCallback(() => {
    queue.current = queue.current.then(async () => {
      const { words: open } = current.current;
      if (!open) return;
      try {
        const access = await deriveAccess(open);
        const remote = await unseal(access, await callStore('read', access));
        if (current.current.words !== open) return;
        const history = mergeHistory(current.current.history, remote.history);
        store({ ...current.current, history });
        if (JSON.stringify(mergeHistory([], remote.history)) !== JSON.stringify(history.map(({ caseNumber, ...entry }) => entry)))
          await callStore('write', access, await seal(access, current.current));
      } catch (error) {
        if (current.current.words !== open) return;
        if ((error as { status?: number }).status === 404) {
          store({ ...current.current, words: '', localOnly: true });
          setNotice({ ok: false, text: '云端记录已被删除，这台设备上的记录还在。' });
        } else setNotice({ ok: false, text: '云端暂时没有同步，记录已保存在这台设备上，下次打开页面会再试。' });
      }
    });
  }, [store]);
  useEffect(() => { void storeEnabled().then(setCloud); sync(); }, [sync]);

  // The first recorded status gets its four words without being asked for.
  const makeWords = useCallback((op: 'create' | 'replace') => {
    queue.current = queue.current.then(async () => {
      const { words: open, details: mine, history: seen } = current.current;
      if (open || !mine || !seen.length || !await storeEnabled()) return;
      setBusy(true);
      try {
        const fresh = await randomWords();
        const [access, who] = await Promise.all([deriveAccess(fresh), caseMark(mine)]);
        if (current.current.details !== mine) return;
        await callStore(op, access, await seal(access, current.current), who);
        store({ ...current.current, words: fresh, localOnly: false });
        setDuplicate(false);
        setNotice({ ok: true, text: '已生成四个词，请现在记下来。忘记后无法找回。' });
      } catch (error) {
        const { status } = error as { status?: number };
        if (status === 409) { setDuplicate(true); setNotice({ ok: false, text: '状态已记录在这台设备上。这个申请已经有云端记录，请输入原来的四个词。' }); }
        else setNotice({ ok: false, text: status === 429 ? '状态已记录在这台设备上。今天生成得太多了，请明天再生成四个词。' : '状态已记录在这台设备上，但四个词没有生成成功，请稍后再试。' });
      } finally { setBusy(false); }
    });
  }, [store]);

  const record = useCallback((text: string) => {
    const { details: mine, history: past } = current.current;
    const result = parseResult(text);
    if (!mine) return setNotice({ ok: false, text: '请先保存签证信息，再记录结果。' }), false;
    if (!result) return setNotice({ ok: false, text: '没有找到查询结果。请在 CEAC 显示状态之后，复制整页文字再粘贴。' }), false;
    if (result.caseNumber !== mine.caseNumber) return setNotice({ ok: false, text: '结果里的申请编号和你保存的不一致，没有记录。' }), false;
    const changed = past[0] && (past[0].status !== result.status || past[0].updated !== result.updated);
    setToday(localDay(new Date()));
    store({ ...current.current, history: addResult(past, result), mask: mask(mine.caseNumber) });
    if (current.current.words) sync();
    else if (!current.current.localOnly) makeWords('create');
    setNotice({ ok: true, text: changed ? `状态有更新：${result.status}` : `已记录：${result.status}` });
    return true;
  }, [store, sync, makeWords]);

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

  // Saving a new application leads straight to its first lookup.
  useEffect(() => {
    if (!startLookup || editing) return;
    lookup.current?.focus({ preventScroll: true });
    lookup.current?.scrollIntoView({ block: 'start' });
    setStartLookup(false);
  }, [startLookup, editing]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    const { details: next, errors: found } = cleanDetails(draft);
    setErrors(found);
    if (Object.keys(found).length) return;
    const sameCase = details ? details.caseNumber === next.caseNumber : !history.length || saved.mask === mask(next.caseNumber);
    if (!sameCase && history.length && !window.confirm('这是另一个申请编号。继续会清空这台设备上现有的状态记录，继续吗？' + (words ? '云端记录会保留，请先记下现在的四个词。' : ''))) return;
    store({ ...(sameCase ? saved : BLANK), details: next, mask: mask(next.caseNumber) });
    if (!sameCase) setKeepChecking(false);
    setDuplicate(false);
    setDraft(next);
    setEditing(false);
    setStartLookup(!sameCase || !history.length);
    setNotice(null);
  };
  const erase = () => {
    if (!window.confirm(words ? '删除这台设备上的全部数据？云端记录会保留，之后仍可用四个词打开。请确认你已记下这四个词。' : '删除这台设备上保存的签证信息和全部状态记录？')) return;
    localStorage.removeItem(STORE);
    current.current = BLANK;
    setSaved(BLANK);
    setDraft(EMPTY); setEditing(true); setNotice(null); setKeepChecking(false); setDuplicate(false);
  };
  const startOver = () => {
    if (window.confirm('重新生成四个词？原来的四个词会失效，云端的旧记录会删除，只保留这台设备上的状态记录。')) makeWords('replace');
  };
  const openWords = async (event: FormEvent) => {
    event.preventDefault();
    const typed = normaliseWords(typedWords);
    if (typed.split(' ').length !== 4) return setNotice({ ok: false, text: '请输入四个英文单词，用空格分开。' });
    setBusy(true);
    try {
      const access = await deriveAccess(typed);
      const remote = await unseal(access, await callStore('read', access));
      const mine = current.current;
      if (mine.details && mine.mask !== remote.mask) return setNotice({ ok: false, text: '这四个词对应的是另一个申请。' });
      store(mine.details ? { ...mine, history: mergeHistory(mine.history, remote.history), words: typed, localOnly: false }
        : { ...BLANK, history: remote.history, words: typed, mask: remote.mask });
      if (mine.details) sync();
      setDuplicate(false); setTypedWords(''); setEditing(false); setNotice(null);
    } catch (error) {
      const status = (error as { status?: number }).status;
      setNotice({ ok: false, text: status === 404 ? '没有找到记录，请检查这四个词的拼写和顺序。' : status === 429 ? '尝试次数太多，请 10 分钟后再试。' : '暂时打不开，请稍后再试。' });
    } finally { setBusy(false); }
  };
  const deleteCloud = async () => {
    if (!window.confirm('删除云端记录？这四个词会失效，这台设备上的记录会保留。')) return;
    setBusy(true);
    try {
      await callStore('delete', await deriveAccess(words));
      store({ ...current.current, words: '', localOnly: true });
      setNotice({ ok: true, text: '云端记录已删除。' });
    } catch { setNotice({ ok: false, text: '没有删除成功，请稍后再试。' }); }
    finally { setBusy(false); }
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

  const wordsInput = (
    <div className="visa-actions">
      <input className="visa-words-input" aria-label="四个词" value={typedWords} onChange={event => setTypedWords(event.target.value)}
        autoComplete="off" autoCapitalize="none" spellCheck={false} />
      <button type="submit" disabled={busy}>{busy ? '正在打开…' : '打开记录'}</button>
    </div>
  );

  return (
    <div className="writing-page visa-page" lang="zh-CN">
      <h1 className="portfolio-title" lang="en">Visa</h1>

      {!editing && <section className="visa-status" aria-label="当前状态">
        {latest ? <>
          <p className="visa-check-state" data-done={checkedToday}>{checkedToday ? '今天已查' : '今天还没查'}<span>上次查询 {time(latest.lastSeen)}</span></p>
          <p className="visa-current" data-tone={explain(latest.status).tone} lang="en">{latest.status}</p>
          <p className="visa-meaning">{explain(latest.status).text}</p>
          <dl className="visa-facts">
            {latest.updated && <div><dt>CEAC 最后更新</dt><dd>{latest.updated}<span>{daysBetween(latest.updated, today)} 天前</span></dd></div>}
            {latest.created && <div><dt>案件创建</dt><dd>{latest.created}<span>{daysBetween(latest.created, today)} 天前</span></dd></div>}
            <div><dt>申请编号</dt><dd>{saved.mask || (details && mask(details.caseNumber))}</dd></div>
          </dl>
        </> : <>
          <p className="visa-check-state">今天还没查</p>
          <p className="visa-meaning">信息已保存。完成下面的第一次查询后，这里会显示你的签证状态。</p>
        </>}
      </section>}

      <p className="visa-notice" role="status" data-ok={notice?.ok}>{notice?.text}</p>

      {editing && <form className="visa-form" onSubmit={save} noValidate>
        <h2>签证信息</h2>
        <p className="visa-lead">护照号和申请编号只保存在这台设备的浏览器里。{cloud && '云端只存加密的状态记录，和一个还原不出编号的去重标记。'}适用于非移民签证（B1/B2、F、J、H、L 等）。</p>
        <div className="visa-fields">
          {field('location', '面签地点', '按 CEAC 的英文写法，可以从列表里选', { list: 'visa-posts' })}
          <datalist id="visa-posts">{POSTS.map(post => <option key={post} value={post} />)}</datalist>
          {field('caseNumber', 'DS-160 申请编号', '确认页上的编号，以 AA 开头')}
          {field('passport', '护照号', '填 DS-160 时用的护照')}
          {field('surname', '姓氏拼音', 'CEAC 只核对前 5 个字母')}
        </div>
        <div className="visa-actions">
          <button className="visa-primary" type="submit">{history.length ? '保存信息' : '保存并开始查询'}</button>
          {(details || words) && <button type="button" onClick={() => { setDraft(details ?? EMPTY); setErrors({}); setEditing(false); }}>取消</button>}
        </div>
        <h3 className="visa-how-title">保存后怎么追踪</h3>
        <ol className="visa-how">
          <li>保存后马上在 CEAC 官网查第一次，验证码由你自己输入。</li>
          {cloud && <li>第一次的状态记录好后，页面会生成四个英文单词。记下它们，换设备也能打开记录。</li>}
          <li>之后每天查一次，直到 Issued。每次都要你自己查，服务器不会替你查。</li>
        </ol>
      </form>}

      {editing && cloud && !details && !words && <form className="visa-section" onSubmit={openWords}>
        <h2>用四个词打开记录</h2>
        <p className="visa-lead">在别的设备上保存过？输入当时生成的四个英文单词。</p>
        {wordsInput}
      </form>}

      {!editing && <>
        {(words || (cloud && details && history.length > 0)) && <section className="visa-section">
          <h2>{words ? '你的四个词' : duplicate ? '这个申请已有云端记录' : '用四个词保存'}</h2>
          {words ? <>
            <p className="visa-lead">请记下来。在任何设备上输入它们，就能打开状态记录。知道这四个词的人都能打开，忘记后无法找回。</p>
            <p className="visa-words" lang="en">{words}</p>
            {!issued && <p className="visa-lead">这四个词会一直记录这个申请，直到 Issued。每天的查询要你自己在 CEAC 上完成，服务器不会替你查。</p>}
            <div className="visa-actions">
              <button type="button" onClick={() => copy('四个词', words)}><Copy size={15} aria-hidden="true" /> 复制</button>
              <button type="button" disabled={busy} onClick={deleteCloud}>删除云端记录</button>
            </div>
          </> : duplicate ? <form onSubmit={openWords}>
            <p className="visa-lead">每个申请只保留一份云端记录。输入原来的四个词，这次的结果会加进去。</p>
            {wordsInput}
            <p className="visa-lead visa-lost">忘了四个词？旧记录无法找回，但可以重新开始一份。</p>
            <div className="visa-actions"><button type="button" disabled={busy} onClick={startOver}>重新生成四个词</button></div>
          </form> : <>
            <p className="visa-lead">不用注册。页面会生成四个英文单词，换设备时输入它们就能看到状态记录。云端只保存加密后的状态、日期和打码的编号。</p>
            <div className="visa-actions"><button type="button" disabled={busy} onClick={() => makeWords('create')}>{busy ? '正在保存…' : '生成四个词'}</button></div>
          </>}
        </section>}

        {issued && !keepChecking && <section className="visa-section">
          <h2>追踪已结束</h2>
          <p className="visa-lead">签证已签发，不用再每天查了。如果加过日历提醒，现在可以删掉。</p>
          <div className="visa-actions"><button type="button" onClick={() => setKeepChecking(true)}>还想再查一次</button></div>
        </section>}

        {(!issued || keepChecking) && !details && <section className="visa-section">
          <h2>在这台设备上查询</h2>
          <p className="visa-lead">云端只有状态记录，没有护照号和申请编号。要在这里查询，请先填一次签证信息。</p>
          <div className="visa-actions"><button className="visa-primary" type="button" onClick={() => setEditing(true)}>填写签证信息</button></div>
        </section>}

        {(!issued || keepChecking) && details && <section className="visa-section">
          <h2 ref={lookup} tabIndex={-1}>{!latest ? '第一次查询' : checkedToday ? '再查一次' : '查询今天的状态'}</h2>
          <p className="visa-lead">CEAC 目前拦截了本站服务器的访问，这不代表信息填错了。请先用下面的方法在官网查询。结果带回来后会加入状态记录，和上次不同时页面会标出更新。</p>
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
        </section>}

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

        {!issued && <section className="visa-section">
          <h2>每日提醒</h2>
          <p className="visa-lead">下载日历文件并打开，手机或电脑的日历每天会提醒你，并附上这个页面的链接。</p>
          <div className="visa-actions">
            <label htmlFor="visa-time">每天</label>
            <input id="visa-time" type="time" required value={remindAt} onChange={event => event.target.value && setRemindAt(event.target.value)} />
            <button type="button" onClick={remind}><CalendarPlus size={17} aria-hidden="true" /> 添加到日历</button>
          </div>
        </section>}

        <section className="visa-section visa-manage">
          <button type="button" onClick={() => { setDraft(details ?? EMPTY); setEditing(true); }}>{details ? '修改签证信息' : '填写签证信息'}</button>
          <button type="button" onClick={erase}>删除全部数据</button>
        </section>
      </>}
    </div>
  );
}
