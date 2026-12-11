import { z } from 'zod';

export const childAvatarId = z.enum(['blue-shirt', 'hairclip', 'glasses', 'curls', 'stripes', 'buns']);
export type ChildAvatarId = z.infer<typeof childAvatarId>;
export const defaultChildAvatar: ChildAvatarId = 'hairclip';
export const childAvatarLabels: Record<ChildAvatarId, string> = {
  'blue-shirt': '短发蓝衬衫', hairclip: '发夹米色衬衫', glasses: '圆眼镜黄毛衣',
  curls: '卷发绿外套', stripes: '条纹上衣', buns: '双发髻青衬衫',
};
