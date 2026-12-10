import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { resolveApiKey } from '@tri-tide/agents';
import type { LlmSettings, RoleSettings } from '@tri-tide/agents';

export interface LlmFile {
  roles: Record<'lord' | 'advisor' | 'chronicler', RoleSettings>;
  pricing: LlmSettings['pricing'];
  retries: number;
  timeoutMs: number;
}

/** .env(gitignore)를 읽고 키가 있는지만 확인한다. 키 값은 어디에도 출력하지 않는다. 없으면 안내 후 종료 */
export function requireApiKey(root: string): void {
  const envFile = join(root, '.env');
  if (existsSync(envFile)) loadEnvFile(envFile);
  if (resolveApiKey()) return;
  console.error(
    [
      'ANTHROPIC_API_KEY(또는 TRITIDE_API_KEY)가 설정되어 있지 않아 LLM 실행을 하지 않았다.',
      '설정 방법(둘 중 하나):',
      '  1) 저장소 루트에 .env 파일을 만들고 한 줄: ANTHROPIC_API_KEY=sk-ant-...   (.env는 gitignore 되어 있다)',
      '  2) 셸에서 export ANTHROPIC_API_KEY=sk-ant-...',
      '키는 https://console.anthropic.com 의 API Keys에서 만든다.',
    ].join('\n'),
  );
  process.exit(2);
}

/** config/llm.json + 환경변수(LORD_MODEL 등) 덮어쓰기 */
export function loadLlmFile(root: string): LlmFile {
  const file = JSON.parse(readFileSync(join(root, 'config/llm.json'), 'utf8')) as LlmFile;
  const roles = structuredClone(file.roles);
  if (process.env.LORD_MODEL) roles.lord.model = process.env.LORD_MODEL;
  if (process.env.ADVISOR_MODEL) roles.advisor.model = process.env.ADVISOR_MODEL;
  if (process.env.CHRONICLER_MODEL) roles.chronicler.model = process.env.CHRONICLER_MODEL;
  for (const r of Object.values(roles)) if (!file.pricing[r.model]) throw new Error(`config/llm.json 가격표에 ${r.model}이 없다`);
  return { ...file, roles };
}
