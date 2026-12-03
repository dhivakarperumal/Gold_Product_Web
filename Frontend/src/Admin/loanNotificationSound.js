let audioContext;

const unlockAudio = () => {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  audioContext ||= new AudioContextClass();
  if (audioContext.state === "suspended") {
    audioContext.resume().catch((error) => {
      console.warn("Unable to enable loan notification sound:", error);
    });
  }
};

if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", unlockAudio, { once: true });
  window.addEventListener("keydown", unlockAudio, { once: true });
}

export function playLoanNotificationSound() {
  try {
    unlockAudio();
    if (!audioContext) return;

    const startTime = audioContext.currentTime;
    [784, 1046.5].forEach((frequency, index) => {
      const start = startTime + index * 0.12;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.2);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.21);
    });
  } catch (error) {
    console.warn("Unable to play loan notification sound:", error);
  }
}
