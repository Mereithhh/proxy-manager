import { Injectable } from '@nestjs/common';
import { execFile } from 'child_process';
import { writeFileSync, unlinkSync, mkdirSync, accessSync, constants } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { randomUUID } from 'crypto';

export interface SingboxConvertOptions {
  mode?: 'both' | 'tun' | 'mixed';
  fakeip?: boolean;
  strictRoute?: boolean;
}

export interface ConvertResult {
  success: boolean;
  json?: string;
  error?: string;
}

@Injectable()
export class SingboxConvertService {
  private binaryPath: string;

  constructor() {
    const candidates = [
      process.env.CLASH2SINGBOX_BIN,
      join(__dirname, '..', 'bin', 'clash2singbox'),
      join(process.cwd(), 'bin', 'clash2singbox'),
      join(process.cwd(), 'server', 'bin', 'clash2singbox'),
    ].filter((p): p is string => Boolean(p));
    this.binaryPath =
      candidates.find((p) => {
        try {
          accessSync(p, constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }) || candidates[0];
  }

  async convert(yamlString: string, opts?: SingboxConvertOptions): Promise<ConvertResult> {
    const tmpDir = join(tmpdir(), 'clash2singbox');
    mkdirSync(tmpDir, { recursive: true });
    const tmpFile = join(tmpDir, `${randomUUID()}.yaml`);
    writeFileSync(tmpFile, yamlString, 'utf-8');

    const args = ['-f', tmpFile];
    if (opts?.mode) {
      args.push('-mode', opts.mode);
    }
    if (typeof opts?.fakeip === 'boolean') {
      args.push(`-fakeip=${opts.fakeip ? 'true' : 'false'}`);
    }
    if (typeof opts?.strictRoute === 'boolean') {
      args.push(`-strict-route=${opts.strictRoute ? 'true' : 'false'}`);
    }

    try {
      return await new Promise<ConvertResult>((resolve) => {
        execFile(
          this.binaryPath,
          args,
          { timeout: 15000, maxBuffer: 10 * 1024 * 1024 },
          (error, stdout, stderr) => {
            if (error) {
              resolve({
                success: false,
                error: stderr || error.message || 'conversion failed',
              });
            } else {
              resolve({ success: true, json: stdout });
            }
          },
        );
      });
    } catch {
      return {
        success: false,
        error: 'clash2singbox binary not found or execution failed',
      };
    } finally {
      try {
        unlinkSync(tmpFile);
      } catch {}
    }
  }
}
