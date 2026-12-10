/**
 * Folds a burst of calls into few: the first call after a quiet spell runs at once; the calls that come
 * within `ms` of a run become one more run, `ms` after it. A steady stream runs once every `ms` and never
 * waits for the stream to stop. No imports, so the tests run it as it is.
 */
export function coalesce(fn, ms) {
  let last = -Infinity;
  let pending = false;
  const run = () => {
    pending = false;
    last = Date.now();
    fn();
  };
  return () => {
    if (pending) return;
    const wait = last + ms - Date.now();
    if (wait <= 0) run();
    else {
      pending = true;
      setTimeout(run, wait);
    }
  };
}
