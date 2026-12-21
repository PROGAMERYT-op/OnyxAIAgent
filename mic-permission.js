// One-time microphone permission for the extension's origin. Side panels can't
// show Chrome's permission prompt, but once granted here the panel can listen.
(() => {
  const card = document.getElementById('card');
  const title = document.getElementById('title');
  const msg = document.getElementById('msg');
  const btn = document.getElementById('allow');

  async function ask() {
    btn.disabled = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach(t => t.stop());
      card.classList.add('ok');
      title.textContent = 'Microphone enabled';
      msg.textContent = 'You can talk to Onyx now. This tab will close by itself.';
      btn.hidden = true;
      try { chrome.runtime.sendMessage({ type: 'mic_permission_granted' }); } catch (e) { /* ignore */ }
      setTimeout(() => window.close(), 1600);
    } catch (e) {
      card.classList.add('bad');
      title.textContent = 'Microphone blocked';
      msg.textContent = 'Click the icon at the left of the address bar, allow the microphone for this extension, then try again.';
      btn.disabled = false;
      btn.textContent = 'Try again';
    }
  }

  btn.addEventListener('click', ask);
  // Ask straight away; the button is there if the prompt was dismissed.
  ask();
})();
