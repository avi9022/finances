import type { Scraper } from '@finances/shared';
import { blinkScraper } from '../scrapers/blink.js';
import { btbScraper } from '../scrapers/btb.js';
import { exodusScraper } from '../scrapers/exodus.js';
import { hapoalimScraper } from '../scrapers/hapoalim.js';
import { leumiScraper } from '../scrapers/leumi.js';
import { meitavScraper } from '../scrapers/meitav.js';
import { menoraScraper } from '../scrapers/menora.js';
import { migdalScraper } from '../scrapers/migdal.js';

export const allScrapers: Scraper[] = [
  hapoalimScraper,
  leumiScraper,
  exodusScraper,
  migdalScraper,
  menoraScraper,
  meitavScraper,
  btbScraper,
  blinkScraper,
];
