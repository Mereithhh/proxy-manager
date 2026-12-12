import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { writeFileSync, unlinkSync, mkdirSync, accessSync, constants } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

export interface ValidateResult {
  valid: boolean;
  errors: string[];
}

@Injectable()
export class ValidateService {
  private mihomoPath: string;

  constructor() {
    const candidates = [
      process.env.MIHOMO_BIN,
      join(__dirname, '..', 'bin', 'mihomo'),
      join(process.cwd(), 'bin', 'mihomo'),
      join(process.cwd(), 'server', 'bin', 'mihomo'),
    ].filter((p): p is string => Boolean(p));
    this.mihomoPath =
      candidates.find((p) => {
        try {
          accessSync(p, constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }) || candidates[0];
  }

  async validate(yamlString: string): Promise<ValidateResult> {
    const tmpDir = join(tmpdir(), 'clash-validate');
    mkdirSync(tmpDir, { recursive: true });
    const tmpFile = join(tmpDir, `${randomUUID()}.yaml`);
    writeFileSync(tmpFile, yamlString, 'utf-8');

    try {
      return await new Promise<ValidateResult>((resolve) => {
        execFile(
          this.mihomoPath,
          ['-t', '-f', tmpFile],
          { timeout: 10000 },
          (error, stdout, stderr) => {
            const output = (stdout || '') + (stderr || '');
            if (!error && output.includes('test is successful')) {
              resolve({ valid: true, errors: [] });
            } else {
              const errors = output
                .split('\n')
                .filter((line) => line.includes('level=error'))
                .map((line) => {
                  const match = line.match(/msg="([^"]+)"/);
                  return match ? match[1] : line;
                });
              if (errors.length === 0 && output.includes('not found')) {
                resolve({
                  valid: false,
                  errors: ['mihomo binary not found, skip validation'],
                });
              } else {
                resolve({
                  valid: false,
                  errors: errors.length > 0 ? errors : ['unknown validation error'],
                });
              }
            }
          },
        );
      });
    } catch {
      return {
        valid: false,
        errors: ['mihomo binary not found, skip validation'],
      };
    } finally {
      try {
        unlinkSync(tmpFile);
      } catch {}
    }
  }
}
