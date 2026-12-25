import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import type { SkillModuleTemplate } from '../../domain/schema/plugin/skill';
import type { AuthoredSkill } from '../authoring';

/** O diretório que o build procura ao lado do `plugin.ts`: uma pasta por skill. */
export const SKILLS_DIR = 'skills';

/**
 * O texto de um arquivo, com os BYTES que ele tem — inclusive um BOM, que a validação então recusa: o
 * cliente confere tamanho e hash, e um byte apagado aqui faria a skill não carregar lá.
 */
const readText = (path: string, shown: string): string => {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
    if (!text.includes('\u0000')) return text;
  } catch {
    // Cai na mesma recusa: para o autor, UTF-8 inválido e arquivo binário são o mesmo problema.
  }
  throw new Error(`${shown} is not UTF-8 text. A skill carries only text files — link to anything else instead.`);
};

const isIgnored = (name: string): boolean => name.startsWith('.') || name === 'node_modules' || name === '__pycache__';

const walk = (root: string, dir: string, shown: string, found: Record<string, string>): void => {
  for (const name of readdirSync(dir).sort()) {
    if (isIgnored(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      walk(root, path, shown, found);
      continue;
    }
    // Com `/` em qualquer sistema: o caminho vira URI. Um nome que não pode viajar entra assim mesmo, e a
    // validação o NOMEIA — some-lo calado deixaria o `SKILL.md` apontando para um arquivo que não existe.
    const key = relative(root, path).split(sep).join('/');
    found[key] = readText(path, `${shown}/${key}`);
  }
};

export const readSkillFiles = (baseDir: string): Map<string, Record<string, string>> => {
  const root = join(baseDir, SKILLS_DIR);
  const found = new Map<string, Record<string, string>>();
  if (!existsSync(root) || !statSync(root).isDirectory()) return found;
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (isIgnored(name) || !statSync(dir).isDirectory()) continue;
    const files: Record<string, string> = {};
    walk(dir, dir, `${SKILLS_DIR}/${name}`, files);
    found.set(name, files);
  }
  return found;
};

const sameFiles = (a: Record<string, string>, b: Record<string, string>): boolean => {
  const paths = Object.keys(a);
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path]);
};

/**
 * O pacote com as skills da pasta. A pasta é a fonte; a declaração em `skills[]` só acrescenta o que não
 * é arquivo. Declarar `files` e ter uma pasta que diz OUTRA coisa é recusa, como em `source`/`sourceFile`.
 */
export const attachSkills = (pkg: MarketplacePlugin, baseDir: string): MarketplacePlugin => {
  const folders = readSkillFiles(baseDir);
  const declared: AuthoredSkill[] = pkg.skills ?? [];
  if (folders.size === 0 && declared.length === 0) return pkg;

  const skills = declared.map((skill): SkillModuleTemplate => {
    const files = folders.get(skill.name);
    folders.delete(skill.name);
    if (skill.files === undefined) {
      if (files === undefined) throw new Error(`Skill "${skill.name}" is declared, but there is no ${SKILLS_DIR}/${skill.name}/ folder.`);
      return { ...skill, files };
    }
    if (files !== undefined && !sameFiles(files, skill.files)) {
      throw new Error(`Skill "${skill.name}" declares "files" that differ from ${SKILLS_DIR}/${skill.name}/ — keep the folder.`);
    }
    return { ...skill, files: skill.files };
  });
  return { ...pkg, skills: [...skills, ...[...folders].map(([name, files]) => ({ name, files }))] };
};
