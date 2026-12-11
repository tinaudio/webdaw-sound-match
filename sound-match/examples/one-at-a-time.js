// Starting one example stops the one already playing; the players are the poster's own.
document.addEventListener("play", function (event) {
  document.querySelectorAll("audio").forEach(function (audio) {
    if (audio !== event.target && !audio.paused) {
      audio.pause();
      audio.currentTime = 0;
    }
  });
}, true);
