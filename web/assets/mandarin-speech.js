const mandarinSpeech = (() => {
  "use strict";

  const synth = "SpeechSynthesisUtterance" in window ? window.speechSynthesis : null;
  let currentUtterance;

  // Some browsers load the voice list asynchronously on the first request.
  synth?.getVoices();

  function stop() {
    if (!currentUtterance) return;
    currentUtterance = null;
    synth.cancel();
  }

  function speak(word, status) {
    if (!synth) {
      status.textContent = "Trình duyệt này không hỗ trợ phát âm.";
      return;
    }
    stop();
    const voices = synth.getVoices();
    const voice = voices.find(item => /^zh[-_]CN$/i.test(item.lang))
      ?? voices.find(item => /^zh[-_]/i.test(item.lang));
    if (voices.length && !voice) {
      status.textContent = "Không tìm thấy giọng tiếng Trung. Hãy cài giọng tiếng Trung trong cài đặt thiết bị.";
      return;
    }
    status.textContent = "";
    const utterance = new SpeechSynthesisUtterance(word);
    utterance.lang = "zh-CN";
    if (voice) utterance.voice = voice;
    utterance.rate = 0.9;
    utterance.onend = () => {
      if (currentUtterance === utterance) currentUtterance = null;
    };
    utterance.onerror = ({ error }) => {
      if (currentUtterance !== utterance) return;
      currentUtterance = null;
      if (error !== "interrupted" && error !== "canceled") {
        status.textContent = "Không thể phát âm. Vui lòng kiểm tra giọng tiếng Trung trên thiết bị.";
      }
    };
    currentUtterance = utterance;
    synth.speak(utterance);
  }

  return { supported: Boolean(synth), speak, stop };
})();
