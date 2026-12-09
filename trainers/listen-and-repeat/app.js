/* Dasha English · Listen & Repeat · 10-test public library. Timed exam-style simulation. */
(() => {
  'use strict';
  const test = window.LR_TEST;
  if (!test || !Array.isArray(test.questions) || test.questions.length !== 7) { location.replace('index.html'); return; }
  const $ = id => document.getElementById(id);
  const player = $('audioPlayer');
  $('testHeading').textContent = test.title;
  $('exerciseTitle').textContent = test.title;
  $('setupScene').src = test.coverImage;
  $('introScene').src = test.coverImage;
  $('setupScene').alt = `Illustration of ${test.title}`;
  $('introScene').alt = `Illustration of ${test.title}`;
  document.title = `${test.title} · Listen & Repeat | Dasha English`;
  // A transcript preview is available without requesting microphone access.
  const allTranscriptList = $('fullTranscriptList');
  for (const question of test.questions) {
    const item = document.createElement('li');
    item.textContent = question.transcript;
    allTranscriptList.appendChild(item);
  }
  function updateTranscriptAvailability() {
    const examSelected = document.querySelector('input[name="mode"]:checked')?.value === 'exam';
    if (examSelected) $('fullTranscript').open = false;
    visible('fullTranscript', !examSelected);
  }
  document.querySelectorAll('input[name="mode"]').forEach(input => {
    input.addEventListener('change', updateTranscriptAvailability);
  });
  updateTranscriptAvailability();
  const screens = ['setup', 'directions', 'intro', 'exercise', 'review'];
  // A practice-only estimate: ETS does not publish a fixed directions-screen duration.
  const EXAM_DIRECTIONS_SECONDS = 15;
  const state = {
    mode: 'practice', index: 0, phase: 'idle', audioToken: 0,
    stream: null, recorder: null, recordings: Array(7).fill(null),
    recordStart: 0, interval: null, transition: null,
    starting: false, fileUrls: []
  };
  const isExam = () => state.mode === 'exam';
  const timerText = n => {
    const v = Math.max(0, Math.floor(n));
    return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
  };
  function showScreen(name) {
    for (const section of screens) $(section).classList.toggle('hidden', section !== name);
    window.scrollTo(0, 0);
  }
  function visible(id, value) { $(id).classList.toggle('hidden', !value); }
  function status(value) { $('exerciseStatus').textContent = value; }
  function clearTimers() {
    if (state.interval !== null) { clearInterval(state.interval); state.interval = null; }
    if (state.transition !== null) { clearTimeout(state.transition); state.transition = null; }
  }
  function stopAudio() {
    ++state.audioToken;
    player.pause();
    player.onended = null;
    player.onerror = null;
    player.ontimeupdate = null;
    player.onloadedmetadata = null;
    player.removeAttribute('src');
    player.load();
    $('soundIndicator').className = 'sound-indicator';
  }
  function stopMic() {
    if (state.stream) state.stream.getTracks().forEach(track => track.stop());
    state.stream = null;
  }
  async function stopRecording() {
    const recorder = state.recorder;
    if (!recorder || recorder.state === 'inactive') return;
    await new Promise(resolve => {
      recorder.addEventListener('stop', resolve, { once: true });
      try { recorder.stop(); } catch (_) { resolve(); }
    });
  }
  function resetActions() {
    ['playPrompt', 'stopRecord', 'nextQuestion', 'retryQuestion', 'skipQuestion'].forEach(name => visible(name, false));
  }
  function audioBarProgress() {
    const duration = Number.isFinite(player.duration) ? player.duration : 0;
    const current = Number.isFinite(player.currentTime) ? player.currentTime : 0;
    const left = duration ? timerText(Math.ceil(Math.max(0, duration - current))) : '--:--';
    const filled = duration ? `${Math.min(100, 100 * current / duration)}%` : '0%';
    if (state.phase === 'introduction') {
      $('introAudioFill').style.width = filled;
      $('introAudioTime').textContent = `${left} left`;
      $('introClock').textContent = left;
    } else if (state.phase === 'listening') {
      $('examAudioFill').style.width = filled;
      $('examAudioTime').textContent = `${left} left`;
      if (isExam()) $('clock').textContent = left;
    }
  }
  function playAudio(src, onFinish, onFail) {
    stopAudio();
    const token = state.audioToken;
    player.src = src;
    player.playbackRate = 1;
    player.ontimeupdate = () => { if (token === state.audioToken) audioBarProgress(); };
    player.onloadedmetadata = () => { if (token === state.audioToken) audioBarProgress(); };
    player.onended = () => { if (token === state.audioToken) onFinish(); };
    player.onerror = () => { if (token === state.audioToken) onFail(); };
    const promise = player.play();
    if (promise && typeof promise.catch === 'function') promise.catch(() => {
      if (token === state.audioToken) onFail();
    });
  }
  function clearRecordedUrls() {
    for (const url of state.fileUrls) URL.revokeObjectURL(url);
    state.fileUrls.length = 0;
  }
  async function start() {
    if (state.starting) return;
    state.starting = true;
    $('start').disabled = true;
    $('setupMessage').textContent = 'Requesting microphone permission…';
    try {
      await stopRecording();
      clearTimers();
      stopAudio();
      stopMic();
      clearRecordedUrls();
      state.mode = document.querySelector('input[name="mode"]:checked')?.value === 'exam' ? 'exam' : 'practice';
      document.body.classList.toggle('exam-mode', isExam());
      if (isExam()) {
        $('fullTranscript').open = false;
        visible('sentenceTranscript', false);
        visible('toggleSentenceTranscript', false);
      }
      state.recordings = Array(test.questions.length).fill(null);
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Your browser does not support microphone recording. Use Chrome or Edge on a secure HTTPS page.');
      state.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      });
      if (!state.stream?.getAudioTracks()?.some(track => track.readyState === 'live')) throw new Error('No active microphone detected.');
      $('setupMessage').textContent = '';
      if (isExam()) startDirections();
      else startIntroduction();
    } catch (err) {
      document.body.classList.remove('exam-mode');
      $('setupMessage').textContent = `Unable to start recording: ${err?.message || 'microphone access was denied'}. Allow microphone access in your browser settings and try again.`;
      showScreen('setup');
      stopMic();
    } finally {
      state.starting = false;
      $('start').disabled = false;
    }
  }
  function startDirections() {
    clearTimers();
    stopAudio();
    state.phase = 'directions';
    showScreen('directions');
    const endsAt = performance.now() + EXAM_DIRECTIONS_SECONDS * 1000;
    const update = () => {
      if (state.phase !== 'directions') return;
      const remaining = Math.max(0, Math.ceil((endsAt - performance.now()) / 1000));
      $('directionsClock').textContent = timerText(remaining);
      if (remaining === 0) {
        clearTimers();
        startIntroduction();
      }
    };
    update();
    state.interval = setInterval(update, 100);
  }
  // A short spoken cue is played between a prompt and the actual response window.
  // Begin recording only after the cue to avoid including it in the student's recording.
  async function speakingCue() {
    try {
      const AudioContextCtor = window.AudioContext || window.webkitAudioContext;
      if (AudioContextCtor) {
        const context = new AudioContextCtor();
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.frequency.value = 820;
        gain.gain.value = 0.07;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start();
        oscillator.stop(context.currentTime + 0.14);
        oscillator.onended = () => { void context.close().catch(() => {}); };
      }
    } catch (_) { /* Sound may be unavailable; continue the simulation. */ }
    await new Promise(resolve => setTimeout(resolve, 170));
  }
  function startIntroduction() {
    state.phase = 'introduction';
    showScreen('intro');
    $('scenarioText').textContent = test.intro;
    $('introExamText').textContent = test.intro;
    visible('introSkip', !isExam());
    visible('introPlay', false);
    $('introStatus').textContent = 'Playing introduction…';
    $('introClock').textContent = '--:--';
    playAudio(test.introAudio, () => showQuestion(0), () => {
      $('introStatus').textContent = 'Audio did not start automatically.';
      $('introPlay').textContent = '▶ Play introduction';
      visible('introPlay', true);
    });
  }
  function showQuestion(index) {
    if (index < 0 || index >= test.questions.length) return;
    clearTimers();
    stopAudio();
    visible('stopOverlay', false);
    state.index = index;
    state.phase = 'listening';
    showScreen('exercise');
    $('exercise').classList.remove('phase-recording');
    $('exercise').classList.add('phase-listening');
    const question = test.questions[index];
    $('activeScene').src = question.image;
    const focus = $('sceneFocus');
    focus.toggleAttribute('hidden', !question.focus);
    if (question.focus) {
      const ring = $('sceneFocusRing');
      ['cx', 'cy', 'rx', 'ry'].forEach((attribute, i) => {
        ring.setAttribute(attribute, question.focus[i]);
      });
    }

    $('activeScene').alt = `${test.title}: orange visual cue for sentence ${index + 1}`;
    $('questionNumber').textContent = `QUESTION ${index + 1} / ${test.questions.length}`;
    $('examQuestionNumber').textContent = `Question ${index + 1} of ${test.questions.length}`;
    $('progress').replaceChildren(...test.questions.map((_, j) => {
      const mark = document.createElement('span');
      if (j < index) mark.className = 'done';
      if (j === index) mark.className = 'active';
      return mark;
    }));
    $('phaseLabel').textContent = 'LISTEN';
    $('actionTitle').textContent = 'Listen carefully.';
    $('actionDesc').textContent = 'Repeat the sentence when the audio finishes.';
    $('clock').textContent = isExam() ? '--:--' : '00:00';
    $('clock').classList.remove('warn');
    $('timeLabel').textContent = isExam() ? 'SENTENCE AUDIO LEFT' : 'RESPONSE TIME';
    $('timerHelper').textContent = isExam() ? 'The response clock starts after the speaking cue.' : 'The timer starts after the prompt.';
    $('soundIndicator').className = 'sound-indicator playing';
    visible('micBanner', false);
    resetActions();
    $('sentenceTranscript').textContent = question.transcript;
    visible('sentenceTranscript', false);
    $('toggleSentenceTranscript').textContent = 'Show transcript';
    $('toggleSentenceTranscript').setAttribute('aria-expanded', 'false');
    visible('toggleSentenceTranscript', !isExam());
    status('Playing sentence…');
    playAudio(question.audio, startResponse, () => {
      state.phase = 'audio-blocked';
      $('soundIndicator').className = 'sound-indicator';
      status('Audio could not start. Tap the button to continue.');
      $('playPrompt').textContent = '▶ Resume prompt';
      visible('playPrompt', true);
      visible('skipQuestion', !isExam());
    });
  }
  async function startResponse() {
    if (state.phase !== 'listening') return;
    state.phase = 'cue';
    const token = state.audioToken;
    $('clock').textContent = '--:--';
    $('timeLabel').textContent = 'SPEAKING CUE';
    status('Wait for the speaking cue…');
    await speakingCue();
    if (token !== state.audioToken || state.phase !== 'cue') return;
    state.phase = 'recording';
    $('clock').textContent = isExam() ? timerText(test.questions[state.index].trainingSeconds) : '00:00';
    $('timeLabel').textContent = 'RESPONSE TIME';
    $('exercise').classList.remove('phase-listening');
    $('exercise').classList.add('phase-recording');
    $('soundIndicator').className = 'sound-indicator recording';
    $('phaseLabel').textContent = 'YOUR TURN';
    $('actionTitle').textContent = 'Repeat the sentence.';
    $('actionDesc').textContent = isExam() ? '' : 'Speak naturally. You can retry after recording.';
    visible('playPrompt', false);
    visible('skipQuestion', false);
    resetActions();
    const question = test.questions[state.index];
    if (!state.stream || !state.stream.getAudioTracks().some(t => t.readyState === 'live')) {
      state.phase = 'microphone-error';
      status('Microphone disconnected. Exit and restart after granting access.');
      $('micBanner').textContent = 'The microphone is no longer available. The current response was not recorded.';
      visible('micBanner', true);
      return;
    }
    try {
      const mimetype = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(type => MediaRecorder.isTypeSupported(type));
      const recorder = mimetype ? new MediaRecorder(state.stream, { mimeType: mimetype }) : new MediaRecorder(state.stream);
      const chunks = [];
      const savedIndex = state.index;
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onstop = () => {
        if (chunks.length) state.recordings[savedIndex] = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (state.recorder === recorder) state.recorder = null;
      };
      state.recorder = recorder;
      recorder.start(250);
      state.recordStart = performance.now();
      status(isExam() ? 'Recording…' : '● Recording your voice');
      $('timerHelper').textContent = isExam() ? 'Recording ends automatically.' : 'Finish when ready. Re-recording is available.';
      visible('stopRecord', !isExam());
      state.interval = setInterval(() => {
        if (state.phase !== 'recording') return;
        const elapsed = (performance.now() - state.recordStart) / 1000;
        $('clock').textContent = isExam() ? timerText(Math.ceil(Math.max(0, question.trainingSeconds - elapsed))) : timerText(elapsed);
        $('clock').classList.toggle('warn', isExam() && question.trainingSeconds - elapsed <= 3);
        if (isExam() && elapsed >= question.trainingSeconds) void finishResponse();
      }, 100);
    } catch (err) {
      state.phase = 'microphone-error';
      status('Your browser could not start recording. Exit and check microphone permission.');
      $('micBanner').textContent = err?.message || 'Recording could not start.';
      visible('micBanner', true);
    }
  }
  async function finishResponse() {
    if (state.phase !== 'recording') return;
    state.phase = 'saving';
    clearTimers();
    visible('stopRecord', false);
    $('soundIndicator').className = 'sound-indicator';
    if (isExam()) visible('stopOverlay', true);
    else status('Saving your response…');
    await stopRecording();
    if (state.phase !== 'saving') return;
    state.phase = 'complete';
    if (isExam()) {
      state.transition = setTimeout(() => {
        visible('stopOverlay', false);
        nextQuestion();
      }, 1450);
    } else {
      $('phaseLabel').textContent = 'RESPONSE SAVED';
      $('actionTitle').textContent = 'Response saved';
      $('actionDesc').textContent = 'Continue, or try recording this sentence again.';
      status(state.recordings[state.index] ? 'Your recording is available in the final review.' : 'No recording was captured.');
      visible('nextQuestion', true);
      visible('retryQuestion', true);
    }
  }
  function nextQuestion() {
    if (state.phase === 'saving' || state.phase === 'recording') return;
    clearTimers();
    if (state.index + 1 >= test.questions.length) endTest();
    else showQuestion(state.index + 1);
  }
  async function skipQuestion() {
    if (isExam()) return;
    await stopRecording();
    state.phase = 'complete';
    nextQuestion();
  }
  async function retryQuestion() {
    if (isExam()) return;
    await stopRecording();
    state.recordings[state.index] = null;
    showQuestion(state.index);
  }
  function createPlayer(src) {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.preload = 'none';
    audio.src = src;
    return audio;
  }
  function endTest() {
    clearTimers();
    stopAudio();
    stopMic();
    visible('stopOverlay', false);
    document.body.classList.remove('exam-mode');
    state.phase = 'review';
    showScreen('review');
    const list = $('reviewList');
    list.replaceChildren();
    test.questions.forEach((q, index) => {
      const card = document.createElement('article');
      card.className = 'review-card';
      const head = document.createElement('div');
      head.className = 'review-card-head';
      const title = document.createElement('strong');
      title.textContent = `Sentence ${index + 1}`;
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = state.recordings[index] ? 'RECORDED' : 'NO RECORDING';
      head.append(title, tag);
      const sentence = document.createElement('p');
      sentence.className = 'review-text';
      sentence.textContent = q.transcript;
      const tracks = document.createElement('div');
      tracks.className = 'review-tracks';
      const reference = document.createElement('div');
      const referenceTitle = document.createElement('span');
      referenceTitle.className = 'track-label';
      referenceTitle.textContent = 'ORIGINAL AUDIO';
      reference.append(referenceTitle, createPlayer(q.audio));
      const response = document.createElement('div');
      const responseTitle = document.createElement('span');
      responseTitle.className = 'track-label';
      responseTitle.textContent = 'YOUR RESPONSE';
      response.append(responseTitle);
      const blob = state.recordings[index];
      if (blob) {
        const url = URL.createObjectURL(blob);
        state.fileUrls.push(url);
        response.append(createPlayer(url));
        const download = document.createElement('a');
        download.className = 'download';
        download.href = url;
        download.download = `answer_${String(index + 1).padStart(2, '0')}.${blob.type.includes('mp4') ? 'm4a' : 'webm'}`;
        download.textContent = 'Download response ↧';
        response.append(download);
      } else {
        const none = document.createElement('p');
        none.className = 'no-record';
        none.textContent = 'Not recorded.';
        response.append(none);
      }
      tracks.append(reference, response);
      card.append(head, sentence, tracks);
      list.append(card);
    });
  }
  async function backToStart() {
    clearTimers();
    stopAudio();
    await stopRecording();
    stopMic();
    visible('stopOverlay', false);
    document.body.classList.remove('exam-mode');
    state.phase = 'idle';
    $('setupMessage').textContent = '';
    showScreen('setup');
  }
  $('toggleSentenceTranscript').addEventListener('click', () => {
    if (isExam()) return;
    const willShow = $('sentenceTranscript').classList.contains('hidden');
    visible('sentenceTranscript', willShow);
    $('toggleSentenceTranscript').textContent = willShow ? 'Hide transcript' : 'Show transcript';
    $('toggleSentenceTranscript').setAttribute('aria-expanded', String(willShow));
  });
  $('start').addEventListener('click', start);
  $('introPlay').addEventListener('click', () => {
    visible('introPlay', false);
    $('introStatus').textContent = 'Playing introduction…';
    playAudio(test.introAudio, () => showQuestion(0), () => {
      visible('introPlay', true);
      $('introStatus').textContent = 'Unable to play introduction. Try again.';
    });
  });
  $('introSkip').addEventListener('click', () => { if (!isExam()) showQuestion(0); });
  $('playPrompt').addEventListener('click', () => showQuestion(state.index));
  $('stopRecord').addEventListener('click', () => { if (!isExam()) void finishResponse(); });
  $('nextQuestion').addEventListener('click', () => { if (!isExam()) nextQuestion(); });
  $('skipQuestion').addEventListener('click', () => { if (!isExam()) void skipQuestion(); });
  $('retryQuestion').addEventListener('click', () => { if (!isExam()) void retryQuestion(); });
  $('exitTest').addEventListener('click', () => void backToStart());
  $('restart').addEventListener('click', async () => { await backToStart(); void start(); });
  $('backToSetup').addEventListener('click', () => void backToStart());
  window.addEventListener('pagehide', () => {
    clearTimers();
    stopAudio();
    if (state.recorder?.state === 'recording') state.recorder.stop();
    stopMic();
    clearRecordedUrls();
  });
})();
