import { requireEnv } from '../env.js';
import type { Scraper } from '@finances/shared';

const USDT_ERC20_CONTRACT = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
const USDT_SOLANA_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';

async function getBtcBalance(address: string): Promise<number> {
  const res = await fetch(`https://blockstream.info/api/address/${address}`);
  if (!res.ok) throw new Error(`BTC balance fetch failed: ${res.status}`);
  const data = (await res.json()) as {
    chain_stats: { funded_txo_sum: number; spent_txo_sum: number };
  };
  const sats = data.chain_stats.funded_txo_sum - data.chain_stats.spent_txo_sum;
  return sats / 1e8;
}

// Public ETH RPC endpoints (no API key required). We try each in order; one having a
// flaky upstream doesn't kill the request. Order is roughly by historical reliability.
const ETH_RPC_ENDPOINTS = [
  'https://ethereum-rpc.publicnode.com',
  'https://eth.llamarpc.com',
  'https://cloudflare-eth.com',
  'https://1rpc.io/eth',
];

async function ethRpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastError: Error = new Error('Unknown ETH RPC error');
  for (const endpoint of ETH_RPC_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!res.ok) throw new Error(`${endpoint} returned ${res.status}`);
      const json = (await res.json()) as { result?: T; error?: { message: string } };
      if (json.error) throw new Error(`${endpoint} returned RPC error: ${json.error.message}`);
      if (json.result === undefined) throw new Error(`${endpoint} returned no result`);
      return json.result;
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw new Error(`All ETH RPC endpoints failed; last error: ${lastError.message}`);
}

async function getEthBalance(address: string): Promise<number> {
  const hex = await ethRpc<string>('eth_getBalance', [address, 'latest']);
  return Number(BigInt(hex)) / 1e18;
}

async function getErc20Balance(tokenContract: string, holder: string, decimals: number): Promise<number> {
  const callData = '0x70a08231' + holder.replace(/^0x/, '').padStart(64, '0');
  const hex = await ethRpc<string>('eth_call', [{ to: tokenContract, data: callData }, 'latest']);
  return Number(BigInt(hex)) / 10 ** decimals;
}

async function getSolanaSplBalance(owner: string, mint: string): Promise<number> {
  const res = await fetch('https://api.mainnet-beta.solana.com', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'getTokenAccountsByOwner',
      params: [owner, { mint }, { encoding: 'jsonParsed' }],
    }),
  });
  if (!res.ok) throw new Error(`Solana RPC failed: ${res.status}`);
  const json = (await res.json()) as {
    result?: {
      value: Array<{
        account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } };
      }>;
    };
    error?: { message: string };
  };
  if (json.error) throw new Error(`Solana RPC error: ${json.error.message}`);
  let total = 0;
  for (const acc of json.result?.value ?? []) {
    total += acc.account.data.parsed.info.tokenAmount.uiAmount ?? 0;
  }
  return total;
}

async function getPricesIls(): Promise<{ bitcoin: number; ethereum: number; tether: number }> {
  const res = await fetch(
    'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,tether&vs_currencies=ils',
  );
  if (!res.ok) throw new Error(`CoinGecko fetch failed: ${res.status}`);
  const data = (await res.json()) as {
    bitcoin?: { ils?: number };
    ethereum?: { ils?: number };
    tether?: { ils?: number };
  };
  const bitcoin = data.bitcoin?.ils;
  const ethereum = data.ethereum?.ils;
  const tether = data.tether?.ils;
  if (!bitcoin || !ethereum || !tether) throw new Error('Incomplete price data from CoinGecko');
  return { bitcoin, ethereum, tether };
}

export const exodusScraper: Scraper = {
  name: 'Exodus',
  async run() {
    const btcAddress = requireEnv('EXODUS_BTC_ADDRESS');
    const ethAddress = requireEnv('EXODUS_ETH_ADDRESS');
    const solAddress = requireEnv('EXODUS_SOL_ADDRESS');

    const [btc, eth, usdtEth, usdtSol, prices] = await Promise.all([
      getBtcBalance(btcAddress),
      getEthBalance(ethAddress),
      getErc20Balance(USDT_ERC20_CONTRACT, ethAddress, 6),
      getSolanaSplBalance(solAddress, USDT_SOLANA_MINT),
      getPricesIls(),
    ]);

    const usdtTotal = usdtEth + usdtSol;

    return {
      source: 'Exodus',
      accounts: [
        { accountNumber: `BTC (${btc.toFixed(6)})`, balance: btc * prices.bitcoin, currency: 'ILS' },
        { accountNumber: `ETH (${eth.toFixed(4)})`, balance: eth * prices.ethereum, currency: 'ILS' },
        { accountNumber: `USDT (${usdtTotal.toFixed(2)})`, balance: usdtTotal * prices.tether, currency: 'ILS' },
      ],
    };
  },
};
