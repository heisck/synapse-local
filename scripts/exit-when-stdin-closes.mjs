/**
 * Loaded with `node --import` into the app server the launcher starts. The launcher holds the other end
 * of stdin; when it dies, even by SIGKILL, the pipe closes and the server stops instead of living on as an orphan.
 */
const stop = (why) => {
  console.warn(`[app] the launcher has gone (${why}); stopping.`);
  process.exit(0);
};
process.stdin.on("end", () => stop("its pipe closed"));
process.stdin.on("error", (error) => stop(error.message));
process.stdin.resume();
