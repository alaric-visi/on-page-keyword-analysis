import './styles.css';
import './types';
import './app';

function initAboutDialog(): void {
  const about = document.getElementById('about-dialog') as HTMLDialogElement | null;
  if (!about) return;

  const open = () => {
    if (!about.open) about.showModal();
  };

  document.getElementById('btn-about')?.addEventListener('click', open);
  document.getElementById('btn-close-about')?.addEventListener('click', () => about.close());
  about.addEventListener('click', (e) => {
    if (e.target === about) about.close();
  });
  about.addEventListener('close', () => {
    if (location.hash === '#about-keyword-analyser') {
      history.replaceState(null, '', location.pathname + location.search);
    }
  });

  if (location.hash === '#about-keyword-analyser') {
    open();
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAboutDialog);
} else {
  initAboutDialog();
}
