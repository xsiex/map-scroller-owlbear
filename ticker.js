let timer = null;

self.onmessage = (e) => {
  const data = e.data || {};
  if (data.cmd === "start") {
    if (timer) clearInterval(timer);
    const interval = data.interval || 33;
    timer = setInterval(() => {
      self.postMessage(Date.now());
    }, interval);
    self.postMessage(Date.now());
  } else if (data.cmd === "stop") {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
  }
};
