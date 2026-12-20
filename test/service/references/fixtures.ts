// Small real files of each kind the references folder takes, for the references tests.

export const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
export const GIF = new TextEncoder().encode('GIF89a\u0001\u0000');
export const PDF = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Pages /Count 2 >>\n2 0 obj << /Type /Page >>\n3 0 obj << /Type/Page >>\n%%EOF');
