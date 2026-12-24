export declare const PROTECTED_PROJECT_SEGMENTS: string[];
export declare const SECRET_FILE_PATTERNS: RegExp[];
export declare function isProtectedProjectName(name: string): boolean;
export declare function isProtectedPath(filePath: string): boolean;
export declare function isSecretPath(filePath: string): boolean;
