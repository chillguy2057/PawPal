import { loadConfig } from './config/env.js';
import { createSupabase } from './lib/supabase.js';
import { createServices } from './services.js';
import { createApp } from './app.js';
import { startJobs } from './jobs.js';

const config = loadConfig();
const supabase = createSupabase(config);
const services = createServices(supabase);
const app = createApp({ config, supabase, services });

app.listen(config.port, () => {
  console.log(`PawPal API listening on http://localhost:${config.port}`);
});
startJobs(services);
