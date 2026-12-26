import { strToU8, unzipSync, zipSync } from 'fflate';
import { LocalizedError } from '../../domain/errors/LocalizedError';
import { STORED_SKILL_MAX_BYTES } from '../../domain/schema/agent/agentSkillStore';
import { SKILL_FILE, SKILL_MAX_FILES, isSkillFilePath } from '../../domain/schema/plugin/skill';

const refuse = (key: string, params?: Record<string, string>): LocalizedError =>
  new LocalizedError(`@core.automation/skills.archive.${key}`, params);

/** O que o sistema operacional de quem compactou põe no meio, e que não é da skill. */
const isLitter = (path: string): boolean =>
  /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i.test(path);

const asText = (path: string, bytes: Uint8Array): string => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (!text.includes('\u0000')) return text;
  } catch {
    // Cai na mesma recusa: não é texto.
  }
  throw refuse('not-text', { path });
};

const readZip = (bytes: Uint8Array): Record<string, Uint8Array> => {
  let files = 0;
  let size = 0;
  const refusals: LocalizedError[] = [];
  const read = (): Record<string, Uint8Array> => {
    // O filtro roda ANTES de descompactar cada arquivo: os limites valem sobre o tamanho que o próprio .zip
    // declara, e o que ele declara é também o espaço que se reserva para o conteúdo.
    return unzipSync(bytes, {
      filter: ({ name, originalSize }) => {
        if (refusals.length > 0 || name.endsWith('/') || isLitter(name)) return false;
        files += 1;
        size += originalSize;
        if (files > SKILL_MAX_FILES) refusals.push(refuse('too-many-files', { limit: String(SKILL_MAX_FILES) }));
        else if (size > STORED_SKILL_MAX_BYTES) refusals.push(refuse('too-large', { limit: String(STORED_SKILL_MAX_BYTES / 1024) }));
        else if (!isSkillFilePath(name)) refusals.push(refuse('path', { path: name }));
        return refusals.length === 0;
      },
    });
  };
  const attempt = (): Record<string, Uint8Array> | null => {
    try {
      return read();
    } catch {
      return null;
    }
  };
  const entries = attempt();
  // A recusa do filtro diz o motivo; a falha da leitura, só que ela falhou.
  if (refusals.length > 0) throw refusals[0];
  if (entries === null) throw refuse('unreadable');
  return entries;
};

/**
 * Os arquivos de UMA skill, de um `.zip` ou de um `SKILL.md` solto. Aceita a pasta da skill ou só o conteúdo
 * dela — os clientes de IA exportam dos dois jeitos. Tudo é recusado aqui, antes de qualquer gravação.
 */
export const readSkillArchive = (fileName: string, bytes: Uint8Array): Record<string, string> => {
  if (/\.md$/i.test(fileName)) {
    if (bytes.length > STORED_SKILL_MAX_BYTES) throw refuse('too-large', { limit: String(STORED_SKILL_MAX_BYTES / 1024) });
    return { [SKILL_FILE]: asText(fileName, bytes) };
  }
  const entries = Object.entries(readZip(bytes));
  const mains = entries.map(([path]) => path).filter((path) => path === SKILL_FILE || path.endsWith(`/${SKILL_FILE}`));
  const depth = Math.min(...mains.map((path) => path.split('/').length));
  const roots = mains.filter((path) => path.split('/').length === depth);
  if (roots.length === 0) throw refuse('no-skill-file');
  if (roots.length > 1) throw refuse('many-skills');
  const root = roots[0].slice(0, -SKILL_FILE.length);
  const outside = entries.find(([path]) => !path.startsWith(root));
  if (outside) throw refuse('outside', { path: outside[0], folder: root });
  return Object.fromEntries(entries.map(([path, content]) => [path.slice(root.length), asText(path, content)]));
};

/** A pasta da skill num `.zip`, na forma que os clientes de IA aceitam. */
export const writeSkillArchive = (name: string, files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, text]) => [`${name}/${path}`, strToU8(text)])));

