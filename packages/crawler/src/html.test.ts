import { expect,it } from 'vitest';
import { parseHtml } from './html.js';
it('extracts text and scoped links without scripts', () => {
  const result = parseHtml('<title>Camp</title><body><script>secret()</script><a href="/camp">Camp</a><a href="https://other.example">Other</a></body>','https://example.com',['https://example.com']);
  expect(result.title).toBe('Camp');
  expect(result.text).not.toContain('secret');
  expect(result.accepted).toEqual(['https://example.com/camp']);
  expect(result.rejected).toEqual(['https://other.example']);
});
it('keeps documents while excluding linked media, including encoded extensions and query strings',()=>{
 const result=parseHtml('<a href="/gallery/photo.JPG?download=1">Photo</a><a href="/art%2Epng">Image</a><a href="/camp.jpg/details">Real page</a><a href="/program?view=full">Program</a>','https://example.com/',['https://example.com']);
 expect(result.accepted).toEqual(['https://example.com/camp.jpg/details','https://example.com/program?view=full']);
 expect(result.rejected).toEqual(['https://example.com/gallery/photo.JPG?download=1','https://example.com/art%2Epng']);
});
