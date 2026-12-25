// 路径与状态：不依赖 playwright，供预检/梳理等纯本地步骤使用
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATE_DIR = process.env.WSBX_STATE_DIR ? resolve(process.env.WSBX_STATE_DIR) : process.cwd();
export const PORTAL = 'https://info.tsinghua.edu.cn/f/info/xxfb_fg/xnzx/index';
export const WSBX_MAP = 'https://wsbx.tsinghua.edu.cn/wsyy/map';
export const WALLET_URL = /\/wsyy\/fpgl/;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function loadEnv() {}
