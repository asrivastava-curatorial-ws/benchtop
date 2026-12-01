/**
 * The Code Runner's desktop side (coderun.rs): which compilers and
 * interpreters are installed, and running a program with them.
 */
import { invoke } from '@tauri-apps/api/core';
import { isDesktop } from './index';

export interface Toolchain {
  readonly id: string;
  readonly program: string | null;
  /** A second program the language needs, when it is missing (java for javac). */
  readonly missingRunner: string | null;
}

export interface NativeRun {
  readonly program: string;
  readonly compileOutput: string;
  readonly compiled: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly timedOut: boolean;
  readonly truncated: boolean;
  readonly compileMs: number;
  readonly runMs: number;
}

export async function toolchains(): Promise<readonly Toolchain[]> {
  if (!isDesktop) return [];
  return invoke<Toolchain[]>('code_toolchains');
}

export async function toolchainVersion(language: string): Promise<string> {
  return invoke<string>('code_version', { language });
}

export async function runNative(language: string, source: string, stdin: string, args: readonly string[], timeoutMs: number): Promise<NativeRun> {
  return invoke<NativeRun>('code_run', { request: { language, source, stdin, args, timeoutMs } });
}

export interface AssemblyResult {
  readonly program: string;
  readonly assembly: string;
  readonly messages: string;
  readonly ok: boolean;
  readonly ms: number;
}

/** Compiles one C, C++, Rust or Go file to assembly with the compiler installed on this computer. */
export async function compileToAssembly(language: string, source: string, opt: string, intel: boolean, flags: readonly string[]): Promise<AssemblyResult> {
  if (!isDesktop) throw new Error('Compiling to assembly needs the Benchtop desktop app and a compiler on this computer.');
  return invoke<AssemblyResult>('code_asm', { request: { language, source, opt, intel, flags } });
}
