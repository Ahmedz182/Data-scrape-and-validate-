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
it('keeps PDF page boundaries and column spacing in the text transcript',()=>{
 const result=parseHtml('<meta name="source-document" content="pdf"><main><section data-page="2"><pre>Week 1    Robotics\nWeek 2    Art</pre></section></main>','https://example.com/guide.pdf',['https://example.com']);
 expect(result.text).toContain('Page 2\nWeek 1    Robotics\nWeek 2    Art');
});
it('discovers image sources only when explicitly enabled',()=>{
 const html='<img src="/dates.png"><a href="/poster.jpg">Poster</a>';
 expect(parseHtml(html,'https://example.com/',['https://example.com']).accepted).toEqual([]);
 expect(parseHtml(html,'https://example.com/',['https://example.com'],true).accepted).toEqual(['https://example.com/poster.jpg','https://example.com/dates.png']);
});
