'use strict';
document.getElementById('allow-microphone').addEventListener('click', async () => {
  const button = document.getElementById('allow-microphone');
  const status = document.getElementById('microphone-status');
  button.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach(track => track.stop());
    status.textContent = 'Microphone enabled. Return to the side panel and press Start recording. You can close this tab.';
  } catch (error) {
    status.textContent = error.name === 'NotAllowedError'
      ? 'Microphone access was not granted. Allow microphone access for ScholarCal in Chrome, then try again.'
      : 'No microphone is available. Check your device and try again.';
  } finally { button.disabled = false; }
});
