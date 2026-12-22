import { describe, expect, it } from 'vitest';
import { resourceKey } from '#server/utils/resource-key';

describe('resourceKey', () => {
  it.each([
    ['api::article.article', 'article'],
    ['api::blog-post.blog-post', 'blog-post'],
    ['api::blog.post', 'blog_post'],
    ['api::blog.payout', 'blog_payout'],
  ])('names %s %s', (uid, key) => {
    expect(resourceKey(uid)).toBe(key);
  });

  it('keeps types apart when their joined names would look alike', () => {
    const uids = ['api::a-b.c', 'api::a.b-c', 'api::a-b-c.a-b-c'];
    expect(new Set(uids.map((uid) => resourceKey(uid))).size).toBe(uids.length);
  });

  it.each(['', 'article', 'api::article', 'api::.article', 'api::a.b.find'])(
    'rejects %j, which is not a content type UID',
    (uid) => {
      expect(() => resourceKey(uid)).toThrow('Not a content type UID');
    },
  );
});
