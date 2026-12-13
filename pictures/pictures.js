'use strict';
const byId = id => document.getElementById(id);
const repo = '/repos/moverzp/image-host';
const statusLine = byId('status');
let token = '';
let chosen;
let loading = false;
let busy = false;
let previous = new Set();
async function api(path, options = {}, credential = token) {
  const headers = {Accept:'application/vnd.github+json'};
  if (credential) headers.Authorization = 'Bearer ' + credential;
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch('https://api.github.com' + path, {
    ...options, headers, cache:'no-store', redirect:'error', signal:AbortSignal.timeout(30000)
  });
  if (!response.ok) {
    const messages = {401:'授权无效或已过期。',403:'请检查仓库写权限或稍后再试。',409:'仓库有更新，请刷新后重试。',422:'文件名已存在，请刷新列表。'};
    throw Error(messages[response.status] || 'GitHub 请求失败（' + response.status + '）');
  }
  return response.json();
}
function card(path) {
  const url = 'https://moverzp.com/image-host/' + path.split('/').map(encodeURIComponent).join('/');
  const item = document.createElement('article');
  item.innerHTML = '<a target="_blank" rel="noopener"><img loading="lazy" alt=""></a><div class="meta"><p></p><div class="row"><button>复制直链</button><button>Markdown</button></div></div>';
  item.querySelector('a').href = url;
  const image = item.querySelector('img');
  let retries = 0;
  image.onerror = () => {
    image.alt = '图片发布中或暂时无法访问';
    if (retries < 12) {
      retries++;
      setTimeout(() => {
        if (item.isConnected) image.src = url + '?check=' + Date.now();
      }, 5000);
    }
  };
  image.src = url;
  item.querySelector('img').alt = path;
  item.querySelector('p').textContent = path;
  item.querySelectorAll('button').forEach((button,index) => {
    const label = button.textContent;
    button.onclick = async () => {
      const value = index ? '![](' + url.replaceAll('(', '%28').replaceAll(')', '%29') + ')' : url;
      try {
        await navigator.clipboard.writeText(value);
        button.textContent = '已复制';
        setTimeout(() => button.textContent = label, 1500);
      } catch { window.prompt('复制图片链接',value); }
    };
  });
  return item;
}
async function refresh() {
  if (loading || busy) return;
  loading = true;
  byId('refresh').disabled = true;
  try {
    const data = await api(repo + '/git/trees/main?recursive=1');
    const paths = data.tree.filter(file => file.type === 'blob' && /\.(png|jpe?g|webp|gif|avif)$/i.test(file.path)).map(file => file.path);
    paths.sort((a,b) => Number(previous.has(a))-Number(previous.has(b)) || b.localeCompare(a));
    previous = new Set(paths);
    const list = byId('list');
    list.replaceChildren(...paths.map(card));
    if (!paths.length) list.innerHTML = '<p class="empty">还没有图片。上传第一张后，链接会出现在这里。</p>';
    if (data.truncated) statusLine.textContent = '列表过长，请到仓库查看完整内容。';
    else if (statusLine.dataset.loadError) { statusLine.textContent = ''; delete statusLine.dataset.loadError; }
  } catch (err) {
    statusLine.dataset.loadError = '1';
    statusLine.textContent = '图片列表加载失败，请刷新重试。' + err.message;
  } finally { loading = false; byId('refresh').disabled = false; }
}
byId('refresh').onclick = refresh;
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
byId('connect').onclick = async () => {
  const key = byId('key').value.trim();
  byId('key').value = '';
  if (!key.startsWith('github_pat_')) { statusLine.textContent = '请使用 GitHub 细粒度令牌。'; return; }
  byId('connect').disabled = true;
  try {
    const user = await api('/user',{},key);
    if (user.id !== 16286727) throw Error('仅限 moverzp 本人上传。');
    const access = await api(repo,{},key);
    if (!access.permissions?.push) throw Error('该账号缺少仓库写入权限。');
    token = key;
    byId('login').hidden = true;
    byId('connected').hidden = false;
    statusLine.textContent = '';
  } catch (err) { statusLine.textContent = err.message; }
  finally { byId('connect').disabled = false; }
};
function clearImage() {
  if (chosen) URL.revokeObjectURL(chosen.preview);
  chosen = null;
  byId('preview').removeAttribute('src');
  byId('file').value = '';
  byId('pending').hidden = true;
}
function disconnect() {
  token = '';
  clearImage();
  byId('login').hidden = false;
  byId('connected').hidden = true;
}
byId('disconnect').onclick = disconnect;
window.addEventListener('pagehide',disconnect);
byId('cancel').onclick = clearImage;
byId('choose').onclick = () => byId('file').click();
function select(file) {
  if (!token || busy || !file) return;
  clearImage();
  const ext = {'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[file.type];
  if (!ext || !file.size || file.size > 10*1024*1024) {
    statusLine.textContent = '请选择 10 MB 以内的 PNG、JPG、WebP 或 GIF 图片。';
    return;
  }
  const preview = URL.createObjectURL(file);
  chosen = {file,preview,path:new Date().toISOString().slice(0,10)+'-'+crypto.randomUUID()+'.'+ext};
  byId('preview').src = preview;
  byId('filename').textContent = file.name;
  byId('pending').hidden = false;
  statusLine.textContent = '';
}
byId('file').onchange = event => select(event.target.files[0]);
document.addEventListener('paste',event => { if (token && event.clipboardData.files.length) {
  byId('direct').open = true;
  select(event.clipboardData.files[0]);
}});
const drop = byId('drop');
drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
drop.ondragleave = () => drop.classList.remove('over');
drop.ondrop = event => { event.preventDefault(); drop.classList.remove('over'); select(event.dataTransfer.files[0]); };
byId('upload').onclick = async () => {
  if (!chosen || !token || busy) return;
  busy = true;
  const current = chosen;
  const controls = byId('connected').querySelectorAll('button');
  controls.forEach(button => button.disabled = true);
  statusLine.textContent = '正在上传…';
  try {
    await byId('preview').decode();
    const content = await new Promise((resolve,reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(Error('读取图片失败'));
      reader.readAsDataURL(current.file);
    });
    if (!token || chosen !== current) return;
    await api(repo + '/contents/' + current.path,{method:'PUT',body:JSON.stringify({message:'Upload image',content,branch:'main'})});
    clearImage();
    byId('list').querySelector('.empty')?.remove();
    byId('list').prepend(card(current.path));
    statusLine.textContent = '已提交，等预览出现后即可使用链接。';
  } catch(err) { statusLine.textContent = '未确认上传成功，请刷新列表核对。' + err.message; }
  finally { busy = false; controls.forEach(button => button.disabled = false); }
};
refresh();
