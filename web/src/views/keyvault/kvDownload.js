/** 키볼트 내보내기(값 제외 — D5) — 서버가 만든 CSV 를 파일로. */
import { downloadFile } from '../../api.js';

export const downloadVaultCsv = () => downloadFile('/settings/key-vault/export', 'key-vault.csv');
