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
  let soundContext = null;
  let replyTarget = null;

  const messageNodes = new Map();
  const emojis = ['💖', '🤡', '😂', '💋', '😥', '🥶'];

  const replyPreview = document.createElement('div');
  replyPreview.id = 'reply-preview';
  replyPreview.className = 'nub-reply-preview hidden';
  els.form.parentNode.insertBefore(replyPreview, els.form);

  const style = document.createElement('style');
  style.textContent = `
    .nub-reply-preview {
      display:flex;
      align-items:center;
      gap:10px;
      padding:9px 12px;
      margin-bottom:8px;
      background:#191d30;
      border-left:3px solid #a78bfa;
      border-radius:9px;
      min-width:0;
    }
    .nub-reply-preview.hidden { display:none !important; }
    .nub-reply-info { flex:1; min-width:0; }
    .nub-reply-label {
      color:#b9a5ff;
      font-size:10px;
      font-weight:700;
      margin-bottom:3px;
    }
    .nub-reply-text {
      color:#e7e8f1;
      font-size:11px;
      overflow:hidden;
      text-overflow:ellipsis;
      white-space:nowrap;
    }
    .nub-reply-close {
      border:0;
      background:transparent;
      color:#aaa;
      font-size:20px;
      cursor:pointer;
      padding:0 5px;
    }
    .message { position:relative; }
    .nub-quoted {
      display:block;
      padding:7px 9px;
      margin-bottom:7px;
      border-left:3px solid #b49cff;
      background:rgba(0,0,0,.15);
      border-radius:6px;
      cursor:pointer;
      max-width:100%;
    }
    .nub-quoted-name {
      display:block;
      font-size:9px;
      font-weight:700;
      color:#c8b8ff;
      margin-bottom:3px;
    }
    .nub-quoted-text {
      display:block;
      font-size:10px;
      overflow:hidden;
      text-overflow:ellipsis;
      white-space:nowrap;
    }
    .nub-reaction-list {
      display:flex;
      flex-wrap:wrap;
      gap:5px;
      margin-top:3px;
    }
    .nub-reaction {
      border:1px solid #45405e;
      background:#202238;
      color:#fff;
      border-radius:15px;
      padding:3px 8px;
      font-size:12px;
      cursor:pointer;
    }
    .nub-reaction.mine {
      border-color:#a78bfa;
      background:#45336f;
    }
    .nub-picker {
      display:flex;
      gap:5px;
      padding:7px;
      background:#171b2b;
      border:1px solid #46405f;
      border-radius:22px;
      box-shadow:0 5px 20px #0008;
      width:max-content;
      max-width:100%;
      z-index:4;
    }
    .nub-picker button {
      border:0;
      background:transparent;
      font-size:19px;
      padding:3px;
      cursor:pointer;
    }
    .nub-picker button:active { transform:scale(1.2); }
    .nub-highlight .bubble {
      outline:2px solid #b49cff;
      outline-offset:3px;
    }
    .message { touch-action:pan-y; }
    .nub-reaction-list:empty { display:none; }

    .nub-seen {
      display:block;
      text-align:right;
      color:#b9a5ff;
      font-size:10px;
      line-height:1.3;
      margin-top:3px;
      padding-right:3px;
    }

    .nub-typing {
      position:sticky;
      bottom:0;
      width:max-content;
      max-width:90%;
      margin:5px auto 2px;
      padding:6px 11px;
      border-radius:14px;
      background:#202238;
      color:#c9baff;
      font-size:11px;
      display:none;
      z-index:2;
    }

    .nub-typing.show { display:block; }
  `;

  document.head.appendChild(style);

  const typingIndicator = document.createElement('div');
  typingIndicator.className = 'nub-typing';
  typingIndicator.textContent = 'Stranger is typing...';
  els.messages.appendChild(typingIndicator);

  let typingActive = false;
  let typingStopTimer = null;

  const seenSent = new Set();

  const seenObserver = ('IntersectionObserver' in window)
    ? new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting || entry.intersectionRatio < 0.5) {
            return;
          }

          const node = entry.target;
          const id = node.dataset.messageId;

          if (
            !id ||
            node.classList.contains('mine') ||
            seenSent.has(id)
          ) {
            return;
          }

          seenSent.add(id);

          socket.emit('message-seen', {
            messageId: id
          });

          seenObserver.unobserve(node);
        });
      }, {
        root: els.messages,
        threshold: [0.5]
      })
    : null;

  function stopTyping() {
    clearTimeout(typingStopTimer);

    if (typingActive) {
      typingActive = false;
      socket.emit('typing', false);
    }
  }

  function resetTypingIndicator() {
    typingIndicator.classList.remove('show');
    typingIndicator.textContent = 'Stranger is typing...';
    stopTyping();
  }

  function unlockMessageSound() {
    try {
      const AudioCtx =
        window.AudioContext || window.webkitAudioContext;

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

        oscillator.frequency.setValueAtTime(
          frequency,
          start
        );

        gain.gain.setValueAtTime(0.0001, start);

        gain.gain.exponentialRampToValueAtTime(
          0.16,
          start + 0.015
        );

        gain.gain.exponentialRampToValueAtTime(
          0.0001,
          start + 0.19
        );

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
    [
      'welcome',
      'search',
      'matched',
      'ended',
      'messages'
    ].forEach(key => {
      els[key].classList.toggle('hidden', key !== name);
    });
  }

  function clearReply() {
    replyTarget = null;
    replyPreview.classList.add('hidden');
    replyPreview.innerHTML = '';
  }

  function setReplyTarget(message) {
    if (!message || !message.id) return;

    replyTarget = {
      id: message.id,
      text: message.text,
      sender: message.sender
    };

    replyPreview.innerHTML = '';

    const info = document.createElement('div');
    info.className = 'nub-reply-info';

    const label = document.createElement('div');
    label.className = 'nub-reply-label';

    label.textContent =
      'Replying to ' +
      (message.mine ? 'yourself' : 'Stranger');

    const text = document.createElement('div');
    text.className = 'nub-reply-text';
    text.textContent = message.text;

    info.append(label, text);

    const close = document.createElement('button');
    close.className = 'nub-reply-close';
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Cancel reply');
    close.addEventListener('click', clearReply);

    replyPreview.append(info, close);
    replyPreview.classList.remove('hidden');

    els.input.focus();
  }

  function jumpToMessage(id) {
    const node = messageNodes.get(id);
    if (!node) return;

    node.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });

    node.classList.add('nub-highlight');

    setTimeout(() => {
      node.classList.remove('nub-highlight');
    }, 1200);
  }

  function renderReactions(messageId, reactions) {
    const node = messageNodes.get(messageId);
    if (!node) return;

    const area = node.querySelector('.nub-reaction-list');
    if (!area) return;

    area.innerHTML = '';

    const counts = new Map();

    reactions.forEach(item => {
      const current = counts.get(item.emoji) || {
        count: 0,
        mine: false
      };

      current.count++;

      if (item.sender === socket.id) {
        current.mine = true;
      }

      counts.set(item.emoji, current);
    });

    counts.forEach((data, emoji) => {
      const button = document.createElement('button');

      button.className =
        'nub-reaction' + (data.mine ? ' mine' : '');

      button.type = 'button';
      button.textContent = emoji + ' ' + data.count;

      button.title = 'Tap to add or remove your reaction';

      button.addEventListener('click', () => {
        socket.emit('message-reaction', {
          messageId,
          emoji
        });
      });

      area.appendChild(button);
    });
  }

  function openReactionPicker(wrap, message) {
    if (!message.id || state !== 'matched') return;

    const old = wrap.querySelector('.nub-picker');
    if (old) old.remove();

    const picker = document.createElement('div');
    picker.className = 'nub-picker';

    emojis.forEach(emoji => {
      const button = document.createElement('button');

      button.type = 'button';
      button.textContent = emoji;

      button.addEventListener('click', event => {
        event.stopPropagation();

        socket.emit('message-reaction', {
          messageId: message.id,
          emoji
        });

        picker.remove();
      });

      picker.appendChild(button);
    });

    wrap.appendChild(picker);
  }

  function addMessage(data, mine) {
    const wrap = document.createElement('div');

    wrap.className =
      `message ${mine ? 'mine' : 'theirs'}`;

    if (data.id) {
      wrap.dataset.messageId = data.id;
    }

    const bubble = document.createElement('div');
    bubble.className = 'bubble';

    if (data.replyTo && data.replyText) {
      const quote = document.createElement('div');
      quote.className = 'nub-quoted';

      const name = document.createElement('span');
      name.className = 'nub-quoted-name';
      name.textContent = data.replySender || 'Reply';

      const quotedText = document.createElement('span');
      quotedText.className = 'nub-quoted-text';
      quotedText.textContent = data.replyText;

      quote.append(name, quotedText);

      quote.addEventListener('click', () => {
        jumpToMessage(data.replyTo);
      });

      bubble.appendChild(quote);
    }

    const messageText = document.createElement('span');
    messageText.textContent = data.text;

    bubble.appendChild(messageText);

    const stamp = document.createElement('span');
    stamp.className = 'message-time';

    stamp.textContent = new Date(
      data.time || Date.now()
    ).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });

    const reactionArea = document.createElement('div');
    reactionArea.className = 'nub-reaction-list';

    wrap.append(bubble, stamp, reactionArea);

    if (mine) {
      const seenLabel = document.createElement('span');

      seenLabel.className = 'nub-seen';
      seenLabel.textContent = '';

      wrap.appendChild(seenLabel);
    }

    els.messages.insertBefore(wrap, typingIndicator);

    if (data.id) {
      messageNodes.set(data.id, wrap);

      if (!mine && seenObserver) {
        seenObserver.observe(wrap);
      }
    }

    const messageInfo = {
      id: data.id,
      text: data.text,
      sender: data.sender,
      mine
    };

    let startX = 0;
    let startY = 0;
    let longPressTimer = null;
    let longPressed = false;

    wrap.addEventListener('pointerdown', event => {
      if (event.target.closest('.nub-picker, .nub-reaction')) {
        return;
      }

      startX = event.clientX;
      startY = event.clientY;
      longPressed = false;

      clearTimeout(longPressTimer);

      longPressTimer = setTimeout(() => {
        longPressed = true;
        openReactionPicker(wrap, messageInfo);
      }, 550);
    });

    wrap.addEventListener('pointermove', event => {
      const dx = event.clientX - startX;
      const dy = event.clientY - startY;

      if (Math.abs(dx) > 12 || Math.abs(dy) > 12) {
        clearTimeout(longPressTimer);
      }
    });

    wrap.addEventListener('pointerup', event => {
      clearTimeout(longPressTimer);

      const dx = event.clientX - startX;
      const dy = event.clientY - startY;

      if (
        !longPressed &&
        dx > 55 &&
        Math.abs(dx) > Math.abs(dy) * 1.3
      ) {
        setReplyTarget(messageInfo);
      }
    });

    wrap.addEventListener('pointercancel', () => {
      clearTimeout(longPressTimer);
    });

    wrap.addEventListener('contextmenu', event => {
      event.preventDefault();
      openReactionPicker(wrap, messageInfo);
    });

    wrap.addEventListener('dblclick', () => {
      openReactionPicker(wrap, messageInfo);
    });

    els.messages.scrollTop = els.messages.scrollHeight;
  }

  function resetMessages() {
    if (seenObserver) {
      messageNodes.forEach(node => {
        seenObserver.unobserve(node);
      });
    }

    els.messages.innerHTML = '';
    els.messages.appendChild(typingIndicator);

    messageNodes.clear();
    seenSent.clear();

    resetTypingIndicator();
    clearReply();
  }

  function setState(next) {
    state = next;

    const connected = next === 'matched';

    els.startActions.classList.toggle(
      'hidden',
      next !== 'idle' && next !== 'ended'
    );

    els.activeActions.classList.toggle(
      'hidden',
      !connected
    );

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

      resetTypingIndicator();
      clearReply();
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
    unlockMessageSound();

    if (!socket.connected) {
      return showToast(
        'Connecting to the chat server. Try again in a moment.'
      );
    }

    resetMessages();

    showStage('search');
    setState('searching');

    socket.emit('find-stranger');
  }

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
    if (state === 'searching') {
      showStage('search');
    }
  });

  socket.on('matched', () => {
    resetMessages();

    showStage('matched');
    setState('matched');
  });

  socket.on('new-message', data => {
    if (
      state === 'matched' &&
      data &&
      typeof data.text === 'string'
    ) {
      showStage('messages');

      const mine = data.sender === socket.id;

      addMessage(data, mine);

      if (!mine) {
        playMessageSound();
      }
    }
  });

  socket.on('reaction-update', data => {
    if (
      !data ||
      !data.messageId ||
      !Array.isArray(data.reactions)
    ) {
      return;
    }

    renderReactions(data.messageId, data.reactions);
  });

  // Seen status
  socket.on('seen-update', data => {
    if (!data || typeof data.messageId !== 'string') {
      return;
    }

    const node = messageNodes.get(data.messageId);

    if (!node || !node.classList.contains('mine')) {
      return;
    }

    const label = node.querySelector('.nub-seen');

    if (label) {
      label.textContent = 'Seen';
    }
  });

  // Typing status
  socket.on('typing-update', isTyping => {
    if (state !== 'matched') {
      typingIndicator.classList.remove('show');
      return;
    }

    typingIndicator.classList.toggle(
      'show',
      isTyping === true
    );

    if (isTyping === true) {
      els.messages.scrollTop = els.messages.scrollHeight;
    }
  });

  socket.on('partner-left', () => {
    resetMessages();

    showStage('ended');
    setState('ended');

    showToast('Your stranger has disconnected.');
  });

  socket.on('chat-ended', () => {
    if (state !== 'ended') {
      resetMessages();

      showStage('ended');
      setState('ended');
    }
  });

  socket.on('chat-error', message => {
    showToast(message);
  });

  socket.on('report-received', () => {
    showToast(
      'Report submitted. Thank you for helping keep chat safe.'
    );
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

    showToast(
      'This site is intended for adults aged 18 and over.'
    );
  });

  $('cancel-search').addEventListener('click', () => {
    socket.emit('next-stranger');

    showStage('welcome');
    setState('idle');
  });

  $('find-again').addEventListener('click', startSearch);

  $('next-chat').addEventListener('click', () => {
    resetMessages();

    showStage('search');
    setState('searching');

    socket.emit('next-stranger');
  });

  $('end-chat').addEventListener('click', () => {
    socket.emit('next-stranger');

    resetMessages();

    showStage('welcome');
    setState('idle');
  });

  // Typing event
  els.input.addEventListener('input', () => {
    if (state !== 'matched') return;

    const hasText = els.input.value.trim().length > 0;

    clearTimeout(typingStopTimer);

    if (hasText) {
      typingActive = true;

      socket.emit('typing', true);

      typingStopTimer = setTimeout(
        stopTyping,
        1800
      );
    } else {
      stopTyping();
    }
  });

  els.input.addEventListener('blur', stopTyping);

  els.form.addEventListener('submit', event => {
    event.preventDefault();

    const text = els.input.value.trim();

    if (!text || state !== 'matched') return;

        socket.emit('send-message', {
      text,
      replyTo: replyTarget ? replyTarget.id : null
    });

    els.input.value = '';
    clearReply();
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
