const FIVE_MINUTES = 5 * 60 * 1000;

// Background work that keeps data consistent over time. Runs inside the API
// process: fine for a single instance. With several instances, move this to
// a Supabase cron job (pg_cron calling expire_stale_bookings()).
export function startJobs({ bookings }, { log = console, interval = FIVE_MINUTES } = {}) {
  async function expire() {
    try {
      const n = await bookings.expireStale();
      if (n > 0) log.info(`expired ${n} stale booking request(s)`);
    } catch (err) {
      log.error('expiring stale bookings failed:', err.message);
    }
  }

  expire();
  const timer = setInterval(expire, interval);
  timer.unref();
  return () => clearInterval(timer);
}
