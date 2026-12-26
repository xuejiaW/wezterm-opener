import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {execFileSync,spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {assetFor,hasEditableFocus,inputEvent,interact,navigateHistory,openPage,resizePage,scrollPage,startBrowser,targetFor} from './src/browser.mjs';
import {clean,decoder,imageFrame,mapPointer,paneSize,viewport} from './src/terminal.mjs';
import {messagesFor,ui} from './src/i18n.mjs';
import {selectPane,sessionUrl} from '../skills/plannotator-side/scripts/open.mjs';

const cwd = fileURLToPath(new URL('.',import.meta.url));
const demo = 'demo/海岸 预览.html';
const full = path.resolve(cwd, demo);
const size = {cols:80,rows:32,width:880,height:800};

test('Viewer language defaults to English and loads only packaged translations', async () => {
  const en=messagesFor();
  const zh=messagesFor('zh-CN');
  assert.equal(en.rendering,'Rendering…');
  assert.equal(zh.rendering,'正在渲染…');
  assert.deepEqual(messagesFor('zh_CN.UTF-8'),zh);
  assert.deepEqual(messagesFor('zh-Hans'),zh);
  assert.equal(messagesFor('../locales/zh-CN'),en);
  assert.equal(messagesFor('fr-FR'),en);
  const catalog=JSON.parse(await readFile(path.join(cwd,'locales/zh-CN.json'),'utf8'));
  assert.deepEqual(Object.keys(catalog).sort(),Object.keys(en).sort());
  for (const key of Object.keys(en)) {
    assert.ok(catalog[key].length>0);
    assert.deepEqual(catalog[key].match(/\{\w+\}/g),en[key].match(/\{\w+\}/g));
  }
  for (const lang of ['en','zh-CN','unknown']) {
    const result=execFileSync(process.execPath,[path.join(cwd,'src/viewer.mjs'),'--help'],{
      env:{...process.env,WEZTERM_VIEWER_LANG:lang},encoding:'utf8',windowsHide:true
    });
    assert.ok(result.includes(messagesFor(lang).usage));
  }
  assert.throws(()=>targetFor(cwd,'http://localhost:99999'),{message:ui.invalidUrl});
});

test('the sidebar selects its own pane and refuses ambiguous fallbacks', () => {
  const entries = [1,2].map(pane_id=>({env:{WEZTERM_PANE:'1'},
    pane:{pane_id,cwd:pathToFileURL(cwd).href,is_active:true}}));
  assert.equal(selectPane(entries,undefined,cwd).pane.pane_id,1);
  assert.equal(selectPane(entries,'2',cwd).pane.pane_id,2);
  assert.throws(()=>selectPane(entries,'0',cwd));
  for (const {env} of entries) delete env.WEZTERM_PANE;
  assert.throws(()=>selectPane(entries,undefined,cwd));
  entries[0].pane.cwd=pathToFileURL(path.dirname(path.resolve(cwd))).href;
  assert.equal(selectPane(entries,undefined,cwd).pane.pane_id,2);
  assert.equal(sessionUrl('http://localhost:5678/a?b=1&c=2'),'http://localhost:5678/a?b=1&c=2');
  for (const url of ['https://example.com','http://localhost:123@evil.com:1234','file:///tmp/a',
    'http://user@localhost:9000','http://localhost']) assert.throws(()=>sessionUrl(url));
});

async function runInWezTerm(t, target, {sidebar=false}={}) {
  const tmp = await mkdtemp(path.join(tmpdir(),'wez-view-'));
  const env = {...process.env,WEZTERM_UNIX_SOCKET:path.join(tmp,'test.sock')};
  delete env.WEZTERM_PANE;
  const config = path.join(tmp,'test.lua');
  await writeFile(config,"return {unix_domains={{name='test',socket_path=os.getenv('WEZTERM_UNIX_SOCKET')}},initial_cols=210}");
  if (target.startsWith('<')) {
    const file = path.join(tmp,'input.html');
    await writeFile(file,target);
    target = file;
  }
  const args = sidebar ? ['-e','console.log("source ready"); process.stdin.resume()']
    : [path.join(cwd,'src/viewer.mjs'),target];
  const server = spawn('wezterm-mux-server',['--config-file',config,'--',process.execPath,...args],
    {env,windowsHide:true,stdio:'ignore'});
  let error;
  server.on('error',err=>{error=err;});
  t.after(async()=>{
    if (server.pid && server.exitCode===null) {
      const closed = once(server,'close');
      server.kill();
      await closed;
    }
    await rm(tmp,{recursive:true,force:true,maxRetries:5});
  });
  function cli(...args) {
    return execFileSync('wezterm',['--config-file',config,'cli','--no-auto-start',...args],
      {env,windowsHide:true,encoding:'utf8',timeout:2500,stdio:['ignore','pipe','pipe']});
  }
  let paneId = '0';
  async function waitFor(pattern) {
    let output;
    for (let i=0;i<75;i++) {
      await delay(200);
      if (error) throw error;
      try { output=cli('get-text','--pane-id',paneId).trim(); } catch (err) { output=err.message; continue; }
      if (typeof pattern==='string' ? output.includes(pattern) : pattern.test(output)) return;
    }
    assert.fail('Expected '+pattern+' in '+output);
  }
  if (sidebar) {
    await waitFor('source ready');
    const script = path.join(cwd,'../skills/plannotator-side/scripts/open.mjs');
    execFileSync(process.execPath,[script,'--url',target],{
      env:{...env,WEZTERM_PANE:paneId},windowsHide:true,timeout:12000,stdio:'pipe'
    });
    const panes = JSON.parse(cli('list','--format','json')).sort((a,b)=>a.left_col-b.left_col);
    assert.equal(panes.length,2);
    const [source,right] = panes;
    assert.equal(String(source.pane_id),paneId);
    assert.equal(right.tab_id,source.tab_id);
    assert.ok(right.left_col > source.left_col);
    assert.ok(Math.abs(right.size.cols / (source.size.cols + right.size.cols) - .45) < .02);
    paneId = String(right.pane_id);
  }
  const send = text=>cli('send-text','--pane-id',paneId,'--no-paste',text);
  return {waitFor,send};
}

// Exercise the real PTY on both platforms, including ConPTY's VT mode on Windows.
test('WezTerm passes wheel and click packets to the running viewer',
    {timeout:45000}, async t=>{
  // Only a wheel event enables the link. The viewer must then intercept the
  // click and show its blocked-link notice without leaving the document.
  const {waitFor,send}=await runInWezTerm(t,'<a style="position:fixed;inset:0">Test</a><script>'+
    'onwheel=()=>document.querySelector("a").href="https://example.invalid/"</script>');
  const guide=ui.webGuide.replace('{live}',ui.live);
  await waitFor(guide);
  send('l');
  await waitFor(ui.webGuide.replace('{live}',ui.pause));
  send('l');
  await waitFor(guide);
  send('i');
  await waitFor(/PNG \d+x\d+  CSS \d+x\d+  \S+ 100%/);
  send('i');
  await waitFor(guide);
  send('b');
  await waitFor(ui.firstPage);
  send('\x1b[<65;8;4M');
  await waitFor(guide);
  send('\x1b[<0;8;4M\x1b[<0;8;4m');
  await waitFor(ui.externalLink);
  send('q');
  await delay(500);
});

test('plannotator-side opens a right split and accepts the first key after clicking Comment',
    {timeout:45000}, async t=>{
  let typed='';
  const server=createServer((req,res)=>{
    if (req.url==='/input') {
      req.setEncoding('utf8');
      req.on('data',s=>{typed+=s;});
      req.on('end',()=>res.end());
    } else {
      res.setHeader('Content-Type','text/html');
      res.end('<button style="position:fixed;inset:0">Comment</button><textarea></textarea><script>'+
        'const field=document.querySelector("textarea");'+
        'document.querySelector("button").onclick=()=>{field.focus()};'+
        'field.oninput=()=>fetch("/input",{method:"POST",body:field.value});</script>');
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const {waitFor,send}=await runInWezTerm(t,'http://127.0.0.1:'+server.address().port,{sidebar:true});
  await waitFor(ui.localGuide);
  send('\x1b[<0;8;4M\x1b[<0;8;4mQwerty测试');
  await waitFor(ui.input);
  for (let i=0;i<40 && !typed.includes('Qwerty测试');i++) await delay(50);
  assert.match(typed,/Qwerty测试/);
  send('\x1b');
  await waitFor(ui.localGuide);
  send('q');
  await delay(500);
});

test('relative, absolute, space, Unicode, file URI all select the same document', () => {
  for (const arg of [demo,'./'+demo,full,pathToFileURL(full).href]) {
    assert.equal(targetFor(cwd,arg).file, full);
  }
  assert.match(targetFor(cwd,demo).url, /%20/);
});

test('web URLs support public sites and ephemeral local app ports', () => {
  for (const url of ['http://localhost:57301','http://127.0.0.1:3000/launch',
      'http://[::1]:8888/?session=x#part']) {
    const target = targetFor(cwd,url);
    assert.equal(target.network,'loopback');
    assert.equal(target.url,new URL(url).href);
  }
  const git = 'https://github.com/xuejiaW/wezterm-opener/commit/282a4de';
  assert.equal(targetFor(cwd,git).network,'public');
  assert.equal(targetFor(cwd,git).url,git);
});

test('no URL credentials, network shares, alternate data streams or unrelated file types', () => {
  for (const arg of ['../file.html','/elsewhere.html','./test.mjs','//example.com/doc.html',
    'http://192.168.1.1/', 'http://local.test@localhost:5555','http://127.0.0.1:4000@evil.test/doc.html',
    'file://example.com/test.html','data:text/html,hi',
    '\\\\server\\share\\report.html','report.txt:report.html','report.html\n','foo\x1b[31m.html']) {
    assert.throws(()=>targetFor(cwd,arg),arg);
  }
});

test('Windows device names remain ordinary paths on macOS', () => {
  for (const name of ['Con.md','PRN.html','aux.png','COM1.pdf']) {
    // Only a platform-specific restriction should reject the path before the file lookup.
    assert.throws(()=>targetFor(cwd,name),process.platform==='win32'
      ? {message:ui.unsupportedPath} : {code:'ENOENT'});
  }
});

test('the local resource handler restricts file types and paths', async () => {
  assert.equal(await assetFor(cwd,'/demo/coast.css'),path.join(cwd,'demo','coast.css'));
  for (const s of ['/../outside.js','/%2e%2e/outside.js','/.git/secret.json','/%2Fetc%2Fpasswd',
                   '/passwords.txt','/demo/%5Cfile.css','/demo/C%3A/test.html']) {
    assert.equal(await assetFor(cwd,s),undefined,s);
  }
});

test('keys survive split reads', () => {
  const events=[];
  const feed = decoder(input=>events.push(input));
  for (const part of ['\x1b[','A\x1b[6~','R+Q']) feed(part);
  assert.deepEqual(events,['up','pagedown','r','+','q']);
  assert.equal(clean('name\x1b\x07.html'),'name.html');
  assert.deepEqual(viewport(size,2),{width:440,height:400});
});

test('pane dimensions keep CSS layout independent of available pixels', () => {
  const metrics = {cols:98, rows:54, pixel_width:1666, pixel_height:1998};
  const pane = paneSize(98,54,metrics);
  assert.deepEqual(pane,{cols:97,rows:52,pixelWidth:1649,pixelHeight:1924,width:1203,height:1404});
  assert.deepEqual(viewport(pane,2),{width:602,height:702});
  const wide = paneSize(219,54,{...metrics,cols:219,pixel_width:3723});
  assert.equal(wide.width,1920);
  assert.equal(wide.pixelWidth,3706);
  assert.deepEqual(paneSize(80,24),{cols:79,rows:22,pixelWidth:790,pixelHeight:484,width:790,height:484});
});

test('physical PNG resolution survives clicks, zoom, scroll and pane resize', {timeout:45000}, async t=>{
  const browser = await startBrowser();
  t.after(()=>browser.close());
  const pane = paneSize(98,54,{cols:98,rows:54,pixel_width:1666,pixel_height:1998});
  const {page,capture} = await openPage(browser,targetFor(cwd,demo),viewport(pane,1));
  const button = page.getByRole('button');
  const dimensions = png=>[png.readUInt32BE(16),png.readUInt32BE(20)];
  const bounds = await button.boundingBox();
  assert.deepEqual(dimensions(await capture(pane)),[1649,1924]);
  assert.deepEqual(dimensions(await capture(pane,1,true)),[1203,1404]);
  assert.deepEqual(dimensions(await capture(pane)),[1649,1924]);
  assert.deepEqual(await button.boundingBox(),bounds);
  assert.equal(await page.locator('footer').innerText(),'视口宽度 1203 px');
  assert.deepEqual(dimensions(await capture(pane,0.5)),[825,962]);
  const zoomed = viewport(pane,1.5);
  await resizePage(page,zoomed,1.5);
  const box = await button.boundingBox();
  const col = 1+Math.floor((box.x+box.width/2)*pane.cols/zoomed.width);
  const row = 1+Math.floor((box.y+box.height/2)*pane.rows/zoomed.height);
  await interact(page,mapPointer({col,row,delta:0},pane,zoomed));
  assert.equal(await button.innerText(),'熄灭灯塔');
  assert.deepEqual(dimensions(await capture(pane)),[1649,1924]);
  const small = paneSize(51,22,{cols:51,rows:22,pixel_width:510,pixel_height:440});
  await resizePage(page,viewport(small,1));
  await page.evaluate(()=>window.scrollTo({top:250,behavior:'instant'}));
  assert.equal(await page.evaluate(()=>scrollY),250);
  const scrolled = await capture(small);
  assert.deepEqual(dimensions(scrolled),[500,400]);
  // The fast PNG encoder uses different compression. Compare every decoded pixel.
  const samePixels = await page.evaluate(async images => {
    const pixels = await Promise.all(images.map(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,'+data;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width,image.height).getContext('2d');
      canvas.drawImage(image,0,0);
      return canvas.getImageData(0,0,image.width,image.height).data;
    }));
    return pixels[0].length === pixels[1].length && pixels[0].every((value,i)=>value===pixels[1][i]);
  }, [scrolled,await page.screenshot()].map(image=>image.toString('base64')));
  assert.ok(samePixels,'capture the current scroll position, not the page origin');
});

test('mouse press, release and wheel survive partial reads without leaking keys', () => {
  const events=[], keys=[];
  const feed=decoder(k=>keys.push(k),ev=>events.push(ev));
  for (const byte of '\x1b[<0;23;5M\x1b[<0;23;5m\x1b[<2;23;5M\x1b[<64;24;7M\x1b[<65;24;7Mq') feed(byte);
  assert.deepEqual(keys,['q']);
  assert.deepEqual(events,[{col:23,row:5,delta:0},{col:24,row:7,delta:-1},{col:24,row:7,delta:1}]);
  assert.deepEqual(mapPointer(events[0],size,viewport(size,1)),{x:247,y:112,delta:0});
  assert.deepEqual(mapPointer(events[0],size,viewport(size,2)),{x:123,y:56,delta:0});
  assert.deepEqual(mapPointer({col:1,row:1,delta:0},size,viewport(size,1)),{x:5,y:12,delta:0});
  assert.deepEqual(mapPointer({col:80,row:32,delta:0},size,viewport(size,1)),{x:874,y:787,delta:0});
  for (const [col,row] of [[0,3],[16,0],[81,8],[21,33],[21,34]]) {
    assert.equal(mapPointer({col,row,delta:0},size,viewport(size,1)),undefined);
  }
});

test('drag selection, mixed case, Chinese text and Escape survive terminal decoding', async ()=>{
  const events=[], keys=[];
  const feed=decoder((k,raw)=>keys.push(k==='escape'?k:inputEvent(k,raw)),ev=>events.push(mapPointer(ev,size,viewport(size,1))));
  feed('\x1b[<0;3;5M\x1b[<32;7;5M\x1b[<0;');
  feed('11;5mQ中🙂\x7f\x1b');
  await delay(90);
  assert.deepEqual(events,[
    {x:27,y:112,delta:0,drag:'start',to:{x:71,y:112,delta:0}},
    {x:27,y:112,delta:0,drag:'end',to:{x:115,y:112,delta:0}}
  ]);
  assert.deepEqual(keys,[{text:'Q'},{text:'中'},{text:'🙂'},{press:'Backspace'},'escape']);
});

test('drag updates before release, clamps the end and keeps a release-only fallback', () => {
  const points=[];
  const feed=decoder(assert.fail,ev=>points.push(mapPointer(ev,size,viewport(size,1))));
  feed('\x1b[<0;3;5M\x1b[<32;7;5M\x1b[<32;7;5M\x1b[<32;11;5M');
  assert.deepEqual(points.map(p=>p.drag),['start','move']);
  assert.equal(points[1].to.x,115);
  feed('\x1b[<0;13;33m');
  assert.equal(points[2].drag,'end');
  assert.equal(points[2].to.y,787);
  feed('\x1b[<0;3;5M\x1b[<0;11;5m');
  assert.deepEqual(points[3],{x:27,y:112,delta:0,to:{x:115,y:112,delta:0}});
});

test('the image occupies the first row and only the bottom row has controls', () => {
  for (const live of [false,true]) {
    const frame = imageFrame(Buffer.from('test'),size,live);
    assert.ok(frame.startsWith('\x1b[1;1H\x1b[2K\x1b]1337;File=inline=1;width=80;height=32;'));
    assert.ok(frame.includes('\x07\x1b[33;1H\x1b[2K'));
    assert.doesNotMatch(frame,/HTML|\.html|100%|点击|LIVE/);
    assert.ok(frame.includes(ui.webGuide.replace('{live}',live?ui.pause:ui.live)));
  }
  const narrow=imageFrame(Buffer.from('test'),{...size,cols:5},false,'中文界面');
  assert.ok(narrow.includes(' 中文\x1b[0m'));
});

test('real browser paints CSS, runs JS, scrolls, resizes and renders the terminal frame', {timeout:45000}, async t => {
  const browser = await startBrowser();
  t.after(()=>browser.close());
  const {page, context, assets} = await openPage(browser,targetFor(cwd,demo),{width:670,height:475});
  assert.equal(await page.title(),'海岸 · HTML 预览');
  assert.equal(await page.locator('footer').innerText(),'视口宽度 670 px');
  assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(248, 246, 239)');
  assert.equal(assets.size,2);
  const picture = await page.screenshot();
  assert.equal(picture.readUInt32BE(16),670);
  const frame = imageFrame(picture,size);
  assert.ok(frame.includes('\x1b]1337;File=inline=1;width=80;height=32;'));
  assert.ok(frame.includes(picture.toString('base64')+'\x07'));
  const button=page.getByRole('button');
  const clickButton=async (element=button) => {
    const bounds=await element.boundingBox(), viewport=page.viewportSize();
    const col=1+Math.floor((bounds.x+bounds.width/2)/viewport.width*size.cols);
    const row=1+Math.floor((bounds.y+bounds.height/2)/viewport.height*size.rows);
    const clicks=[];
    const feed=decoder(assert.fail,event=>clicks.push(mapPointer(event,size,viewport)));
    feed('\x1b[<0;'+col+';'+row+'M\x1b[<0;'+col+';'+row+'m');
    assert.equal(clicks.length,1);
    return await interact(page,clicks[0]);
  };
  await clickButton();
  assert.equal(await button.innerText(),'熄灭灯塔');
  const entry = page.url();
  assert.equal(await navigateHistory(page,'back'),ui.firstPage);
  assert.equal(await navigateHistory(page,'forward'),ui.lastPage);
  assert.equal(page.url(),entry);
  assert.equal(await button.innerText(),'熄灭灯塔');
  assert.equal(await page.locator('.light').first().isVisible(),true);
  assert.ok(!picture.equals(await page.screenshot()));
  await clickButton();
  assert.equal(await button.innerText(),'点亮灯塔');
  await clickButton(page.getByRole('link',{name:/沿海岸走/}));
  assert.match(page.url(),/#walk$/);
  await page.waitForFunction(()=>window.scrollY>0);
  await navigateHistory(page,'back');
  await page.waitForFunction(()=>window.scrollY===0);
  assert.ok(!page.url().includes('#'));
  await navigateHistory(page,'forward');
  assert.match(page.url(),/#walk$/);
  await navigateHistory(page,'back');
  await page.waitForFunction(()=>window.scrollY===0);
  await interact(page, {x:220,y:230,delta:110});
  await page.waitForFunction(()=>window.scrollY>0);
  const before=await page.evaluate(()=>window.scrollY);
  await scrollPage(page,250);
  assert.ok(await page.evaluate(()=>window.scrollY)>before);
  assert.ok(!picture.equals(await page.screenshot()));
  await resizePage(page,{width:375,height:640});
  await page.evaluate(()=>window.scrollTo(0,0));
  await clickButton();
  assert.equal(await button.innerText(),'熄灭灯塔');
  assert.equal(await page.locator('footer').innerText(),'视口宽度 375 px');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await page.evaluate(()=>fetch('https://example.invalid/no.js').then(()=>true,()=>false)),false);
  await context.close();

  const server=createServer((req,res)=>{
    if(req.url==='/submit' && req.method==='POST'){
      let text='';
      req.setEncoding('utf8');
      req.on('data',chunk=>{text+=chunk;});
      req.on('end',()=>res.end(text));
      return;
    }
    if(req.url==='/') return res.end('<html><body><textarea></textarea><p>Temporary text for selection</p></body></html>');
    if(req.url==='/mount') return res.end('<body><script>setTimeout(()=>document.body.textContent="Ready",160)</script>');
    if(req.url==='/redirect.html') return res.writeHead(302,{Location:'http://127.0.0.1:1/blocked.html'}).end();
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
    if(req.url==='/detail.html') return res.end('<title>第二页</title><h1>抵达第二页</h1>');
    res.end('<title>内网预览</title><style>a{display:block;line-height:60px}</style>'+
      '<a href="./detail.html">本地链接</a><a target="_blank" href="./detail.html">新窗口</a>'+
      '<a href="https://example.invalid/not-allowed.html">外部链接</a>'+
      '<a href="./redirect.html">跳转</a>');
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const loopback='http://127.0.0.1:'+server.address().port;
  const spa=await openPage(browser,targetFor(cwd,loopback+'/mount'),{width:600,height:400});
  assert.equal(await spa.page.evaluate(()=>document.body.innerText),'Ready');
  await spa.page.setContent('<main style="position:fixed;inset:0;overflow-y:auto"><div style="height:2000px"></div></main>');
  await scrollPage(spa.page,180);
  assert.deepEqual(await spa.page.evaluate(()=>[window.scrollY,document.querySelector('main').scrollTop]),[0,180]);
  await scrollPage(spa.page,-1e8);
  assert.equal(await spa.page.evaluate(()=>document.querySelector('main').scrollTop),0);
  await spa.context.close();
  const app=await openPage(browser,targetFor(cwd,loopback),{width:600,height:400});
  assert.equal(await hasEditableFocus(app.page),false);
  await app.page.evaluate(()=>{
    const input = document.body.appendChild(document.createElement('input'));
    input.readOnly = true;
    input.focus();
  });
  assert.equal(await hasEditableFocus(app.page),false);
  await app.page.evaluate(()=>{
    const editor = document.body.appendChild(document.createElement('div'));
    editor.contentEditable = 'true';
    editor.focus();
  });
  assert.equal(await hasEditableFocus(app.page),true);
  await app.page.locator('textarea').focus();
  assert.equal(await hasEditableFocus(app.page),true);
  await interact(app.page,{text:'Review 反馈'});
  assert.equal(await app.page.evaluate(async()=>{
    const response=await fetch('/submit',{method:'POST',body:document.querySelector('textarea').value});
    return response.text();
  }),'Review 反馈');
  const p=await app.page.locator('p').boundingBox();
  const drag=async (phase,offset)=>interact(app.page,{x:p.x,y:p.y+7,drag:phase,to:{x:p.x+offset,y:p.y+7}});
  await drag('start',40);
  const partial=await app.page.evaluate(()=>getSelection().toString());
  assert.ok(partial.length>0);
  await drag('move',110);
  const extended=await app.page.evaluate(()=>getSelection().toString());
  assert.ok(extended.length>partial.length);
  await drag('end',110);
  assert.equal(await app.page.evaluate(()=>getSelection().toString()),extended);
  await interact(app.page,{x:p.x,y:p.y+7,to:{x:p.x+110,y:p.y+7}});
  assert.match(await app.page.evaluate(()=>getSelection().toString()),/Temporary/);
  await app.context.close();
  const blocked = [];
  const local=await openPage(browser,targetFor(cwd,loopback+'/doc.html'),{width:500,height:400},s=>blocked.push(s));
  assert.equal(await local.page.title(),'内网预览');
  for (const y of [35,95]) {
    await interact(local.page,{x:41,y});
    await local.page.waitForURL(loopback+'/detail.html');
    assert.equal(await local.page.title(),'第二页');
    assert.equal(local.context.pages().length,1);
    await navigateHistory(local.page,'back');
    assert.equal(await local.page.title(),'内网预览');
    assert.equal(await navigateHistory(local.page,'back'),ui.firstPage);
    await navigateHistory(local.page,'forward');
    assert.equal(await local.page.title(),'第二页');
    await navigateHistory(local.page,'back');
    assert.equal(await local.page.title(),'内网预览');
  }
  assert.equal(await interact(local.page,{x:41,y:155}),ui.externalLink);
  assert.equal(await local.page.title(),'内网预览');
  await interact(local.page,{x:41,y:215});
  await local.page.waitForTimeout(100);
  assert.equal(blocked.length,1);
  assert.equal(await local.page.title(),'内网预览');
  await local.context.close();
  await assert.rejects(openPage(browser,targetFor(cwd,loopback+'/redirect.html'),{width:500,height:400}));
});


import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';

test('Viewer renders local images, Markdown without active content, and multiple PDF pages', {timeout:60000}, async t=>{
  const tmp=await mkdtemp(path.join(tmpdir(),'opener-'));
  t.after(()=>rm(tmp,{recursive:true,force:true}));
  const browser=await startBrowser();
  t.after(()=>browser.close());
  const src=await browser.newPage({viewport:{width:500,height:230}});
  const browserLanguage=await src.evaluate(()=>navigator.language);
  await src.setContent('<style>body{background:#373}</style><p>Preview</p><p style="break-before:page">Page 2</p>');
  await src.screenshot({path:path.join(tmp,'sample.png')});
  await src.pdf({path:path.join(tmp,'test.pdf')});
  await src.close();
  const view=async name=>openPage(browser,targetFor(cwd,path.join(tmp,name)),{width:320,height:420});
  const image=await view('sample.png');
  assert.equal(await image.page.evaluate(()=>navigator.language),browserLanguage);
  assert.equal(await image.page.locator('img').getAttribute('alt'),ui.imageAlt);
  assert.equal(await image.page.locator('img').evaluate(el=>el.naturalWidth),500);
  assert.equal(await image.page.locator('img').evaluate(el=>el.width),320);
  await interact(image.page,{x:100,y:200});
  assert.equal(await image.page.locator('img').evaluate(el=>el.width),500);
  await image.context.close();
  await writeFile(path.join(tmp,'报告 1.md'),'# Hello\n\n![hi](sample.png)\n\n<script>window.bad=true</script>\n\n[X](javascript:alert%281%29)');
  const doc=await view('报告 1.md');
  assert.equal(await doc.page.locator('h1').innerText(),'Hello');
  assert.equal(await doc.page.locator('script,a').count(),0);
  assert.equal(await doc.page.locator('img').evaluate(el=>el.naturalWidth),500);
  assert.equal(doc.assets.size,2);
  await doc.context.close();
  const pdf=await view('test.pdf');
  const page=pdf.page;
  assert.equal(await page.locator('#prev').innerText(),'‹ '+ui.previous);
  assert.equal(await page.locator('#next').innerText(),ui.next+' ›');
  assert.equal(await page.locator('#count').getAttribute('data-error'),ui.pdfError);
  assert.equal(await page.locator('#count').innerText(),'1 / 2');
  const shot=await page.screenshot();
  await page.click('#next');
  await page.waitForFunction(()=>document.querySelector('#count').textContent==='2 / 2');
  assert.ok(!shot.equals(await page.screenshot()));
  assert.equal(await page.isDisabled('#next'),true);
  await pdf.context.close();
});
