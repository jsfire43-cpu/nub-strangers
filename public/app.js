
(() => {
  const $ = id => document.getElementById(id);
  const socket = io({ transports: ['websocket', 'polling'] });

  const els = {
    connection: $('connection-label'),
    welcome: $('welcome-state'),
    search: $('search-state'),
    matched: $('matched-state'),
    ended: $('ended-state'),
    messages: $('messages'),
    status: $('status-text'),
    statusDot: $('status-dot'),
    startActions: $('start-actions'),
    activeActions: $('active-actions'),
    form: $('message-form'),
    input: $('message-input'),
    report: $('report-button'),
    timer: $('chat-timer'),
    toast: $('toast'),
    ageModal: $('age-modal'),
    reportModal: $('report-modal')
  };

  let state = 'idle';
  let chatStartedAt = 0;
  let timerInterval = null;
  let toastTimeout = null;

  // Message notification sound
  let soundContext = null;

  function unlockMessageSound() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      if (!soundContext) {
        soundContext = new AudioCtx();
      }

      if (soundContext.state === 'suspended') {
        soundContext.resume();
      }
    } catch (error) {}
  }

  function playMessageSound() {
    try {
      if (!soundContext) return;

      if (soundContext.state === 'suspended') {
        soundContext.resume();
      }

      const now = soundContext.currentTime;

      [880, 1174.66].forEach((frequency, index) => {
        const oscillator = soundContext.createOscillator();
        const gain = soundContext.createGain();
        const start = now + index * 0.13;

        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(frequency, start);

        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.16, start + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.19);

        oscillator.connect(gain);
        gain.connect(soundContext.destination);

        oscillator.start(start);
        oscillator.stop(start + 0.2);
      });
    } catch (error) {}
  }

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.add('show');

    clearTimeout(toastTimeout);

    toastTimeout = setTimeout(() => {
      els.toast.classList.remove('show');
    }, 2600);
  }

  function showStage(name) {
    ['welcome', 'search', 'matched', 'ended', 'messages']
      .forEach(key => {
        els[key].classList.toggle('hidden', key !== name);
      });
  }

  function setState(next) {
    state = next;

    const connected = next === 'matched';

    els.startActions.classList.toggle(
      'hidden',
      next !== 'idle' && next !== 'ended'
    );

    els.activeActions.classList.toggle('hidden', !connected);
    els.form.classList.toggle('hidden', !connected);
    els.report.classList.toggle('hidden', !connected);

    els.statusDot.classList.toggle(
      'active',
      next === 'searching' || connected
    );

    els.status.textContent = ({
      idle: 'Ready when you are',
      searching: 'Searching for a stranger...',
      matched: 'You are connected',
      ended: 'Conversation ended'
    })[next];

    if (!connected) {
      clearInterval(timerInterval);
      els.timer.textContent = '';
    }

    if (connected) {
      chatStartedAt = Date.now();

      clearInterval(timerInterval);

      timerInterval = setInterval(() => {
        const seconds = Math.floor(
          (Date.now() - chatStartedAt) / 1000
        );

        els.timer.textContent =
          `${String(Math.floor(seconds / 60)).padStart(2, '0')}:` +
          `${String(seconds % 60).padStart(2, '0')}`;
      }, 1000);

      els.input.focus();
    }
  }

  function startSearch() {
    // Enable sound after the visitor's first tap
    unlockMessageSound();

    if (!socket.connected) {
      return showToast(
        'Connecting to the chat server. Try again in a moment.'
      );
    }

    els.messages.innerHTML = '';

    showStage('search');
    setState('searching');

    socket.emit('find-stranger');
  }

  function addMessage(text, mine, time) {
    const wrap = document.createElement('div');
    wrap.className = `message ${mine ? 'mine' : 'theirs'}`;

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = text;

    const stamp = document.createElement('span');
    stamp.className = 'message-time';

    stamp.textContent = new Date(time).toLocaleTimeString(
      [],
      { hour: '2-digit', minute: '2-digit' }
    );

    wrap.append(bubble, stamp);
    els.messages.appendChild(wrap);

    els.messages.scrollTop = els.messages.scrollHeight;
  }

  // Live online counter
  socket.on('online-count', count => {
    const total = Number(count);

    els.connection.textContent =
      `${total} ${total === 1 ? 'Person' : 'People'} Online`;
  });

  socket.on('connect', () => {
    els.connection.textContent = 'Updating...';
  });

  socket.on('disconnect', () => {
    els.connection.textContent = 'Reconnecting...';

    if (state === 'matched' || state === 'searching') {
      showStage('ended');
      setState('ended');
      showToast('Connection lost. Please try again.');
    }
  });

  socket.on('searching', () => {
    if (state === 'searching') showStage('search');
  });

  socket.on('matched', () => {
    els.messages.innerHTML = '';
    showStage('matched');
    setState('matched');
  });

  // Incoming and outgoing messages
  socket.on('new-message', data => {
    if (
      state === 'matched' &&
      data &&
      typeof data.text === 'string'
    ) {
      showStage('messages');

      const mine = data.sender === socket.id;

      addMessage(
        data.text,
        mine,
        data.time || Date.now()
      );

      // Sound only when the other person sends a message
      if (!mine) {
        playMessageSound();
      }
    }
  });

  socket.on('partner-left', () => {
    showStage('ended');
    setState('ended');
    showToast('Your stranger has disconnected.');
  });

  socket.on('chat-ended', () => {
    if (state !== 'ended') {
      showStage('ended');
      setState('ended');
    }
  });

  socket.on('chat-error', message => showToast(message));

  socket.on('report-received', () => {
    showToast('Report submitted. Thank you for helping keep chat safe.');
  });

  $('start-chat').addEventListener('click', () => {
    if (localStorage.getItem('nub18') !== 'yes') {
      els.ageModal.classList.remove('hidden');
      return;
    }

    startSearch();
  });

  $('confirm-age').addEventListener('click', () => {
    localStorage.setItem('nub18', 'yes');
    els.ageModal.classList.add('hidden');
    startSearch();
  });

  $('leave-site').addEventListener('click', () => {
    els.ageModal.classList.add('hidden');
    showToast('This site is intended for adults aged 18 and over.');
  });

  $('cancel-search').addEventListener('click', () => {
    socket.emit('next-stranger');
    showStage('welcome');
    setState('idle');
  });

  $('find-again').addEventListener('click', startSearch);

  $('next-chat').addEventListener('click', () => {
    els.messages.innerHTML = '';
    showStage('search');
    setState('searching');
    socket.emit('next-stranger');
  });

  $('end-chat').addEventListener('click', () => {
    socket.emit('next-stranger');
    showStage('welcome');
    setState('idle');
  });

  els.form.addEventListener('submit', event => {
    event.preventDefault();

    const text = els.input.value.trim();

    if (!text || state !== 'matched') return;

    socket.emit('send-message', { text });
    els.input.value = '';
  });

  $('report-button').addEventListener('click', () => {
    els.reportModal.classList.remove('hidden');
  });

  $('close-report').addEventListener('click', () => {
    els.reportModal.classList.add('hidden');
  });

  $('submit-report').addEventListener('click', () => {
    socket.emit('report-user', {
      reason: $('report-reason').value
    });

    els.reportModal.classList.add('hidden');
    showStage('search');
    setState('searching');
  });

  $('safety-link').addEventListener('click', () => {
    showToast(
      'Never share passwords, financial details, your address or private photos. Block and report abusive users.'
    );
  });
})();
