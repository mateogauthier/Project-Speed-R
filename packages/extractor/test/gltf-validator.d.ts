// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

declare module "gltf-validator" {
  export interface ValidationReport {
    issues: {
      numErrors: number;
      numWarnings: number;
      messages: { code: string; message: string; severity: number; pointer?: string }[];
    };
  }
  export function validateBytes(data: Uint8Array): Promise<ValidationReport>;
}
