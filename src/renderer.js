const choose = async () => {
  const files = await window.wisam.selectFiles();
  const target = document.getElementById('selected');
  if (!files.length) { target.textContent = 'لم يتم اختيار ملفات بعد'; return; }
  const total = files.reduce((n, f) => n + f.size, 0);
  target.textContent = files.map(f => f.name).join('، ') + ' — ' + formatBytes(total);
  document.getElementById('chooseFiles').textContent = '✓ تم اختيار ' + files.length + ' ملف';
};
function formatBytes(bytes) { if (!bytes) return '0 B'; const units=['B','KB','MB','GB','TB']; const i=Math.floor(Math.log(bytes)/Math.log(1024)); return (bytes/Math.pow(1024,i)).toFixed(1)+' '+units[i]; }
document.getElementById('chooseFiles').addEventListener('click', choose);
document.getElementById('browse').addEventListener('click', choose);
