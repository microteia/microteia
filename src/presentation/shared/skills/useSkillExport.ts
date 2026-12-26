import { useCallback } from 'react';
import { writeSkillArchive } from '../../../infrastructure/skills/skillArchive';

/** Baixa a skill num `.zip`, na forma que os clientes de IA importam. */
export const useSkillExport = (): ((name: string, files: Record<string, string>) => void) =>
  useCallback((name, files) => {
    const url = URL.createObjectURL(new Blob([writeSkillArchive(name, files) as BlobPart], { type: 'application/zip' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${name}.zip`;
    anchor.click();
    URL.revokeObjectURL(url);
  }, []);
