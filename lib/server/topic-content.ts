import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { PublishedCourse } from '../classroom-contract';
import { TOPIC_CATALOG, withTopicCoverArtwork, type TopicCard } from '../topic-learning';
import { courseAssetPaths, courseAssetPattern, courseIdPattern, courseVersionPattern, readCourseAsset, readCoursePackage, type CourseAsset } from './course-package';

type BundledCourse = PublishedCourse & { topic: NonNullable<PublishedCourse['topic']> };
type TopicContent = { courses: BundledCourse[]; cards: TopicCard[] };
const reservedIds = new Set(['classroom', 'login', 'me', 'picnic', 'robot-reading', ...TOPIC_CATALOG.map(card => card.id)]);
const bundledRoot = resolve(process.cwd(), 'courses', 'topics');

async function directories(path: string) {
  const entries = await readdir(path, { withFileTypes: true });
  if (entries.some(entry => entry.isSymbolicLink())) throw new Error('Course package directories cannot contain symbolic links.');
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
}

function topicCard(course: BundledCourse): TopicCard {
  const { id, title, subtitle, description, durationMinutes, words, objectives, reading } = course;
  const { category, difficulty } = course.topic;
  const { image, width, height, id: firstPageId } = course.pages[0];
  const firstStep = course.steps.find(step => step.pageId === firstPageId) ?? course.steps[0];
  return withTopicCoverArtwork({
    id, title, subtitle, description, durationMinutes, words, objectives, category, difficulty,
    categoryLabel: category === 'science' ? '科技' : '生活',
    difficultyLabel: difficulty === 'intermediate' ? '进阶表达' : '基础开口',
    coverImage: image,
    preview: { image, width, height, passage: firstStep.reading?.passage ?? firstStep.english },
    source: reading ? { title: reading.sourceTitle, url: reading.sourceUrl } : null,
  }, course.cover);
}

export function mergePublishedTopicCards(existing: readonly TopicCard[], published: readonly PublishedCourse[]): TopicCard[] {
  const cards = new Map(existing.map(card => [card.id, card]));
  for (const course of published) {
    if (course.topic) cards.set(course.id, topicCard({ ...course, topic: course.topic }));
  }
  return [...cards.values()];
}

export async function loadTopicContent(root: string): Promise<TopicContent> {
  const folder = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!folder) return { courses: [], cards: [] };
  if (!folder.isDirectory()) throw new Error('Course catalog root must be a directory.');

  const courses: BundledCourse[] = [];
  const cards: TopicCard[] = [];
  for (const id of (await directories(root)).sort()) {
    if (!courseIdPattern.test(id) || id.length > 80) throw new Error('Invalid course package directory ID.');
    if (reservedIds.has(id)) throw new Error('Reserved course package directory ID: ' + id);
    const path = join(root, id);
    const versions = (await directories(path)).sort((a, b) => a.length - b.length || a.localeCompare(b, 'en'));
    let latest: BundledCourse | undefined;
    for (const version of versions) {
      if (!courseVersionPattern.test(version) || version.length > 30) {
        throw new Error('Course versions must use positive integer directory names.');
      }
      const result = await readCoursePackage(join(path, version));
      if (!result.course) throw new Error(id + '/' + version + ': ' + result.errors.join('; '));
      const course = result.course;
      latest = {
        ...course,
        topic: course.topic ?? { category: course.reading ? 'science' : 'life', difficulty: 'starter' },
        sessionLimitSeconds: course.sessionLimitSeconds ?? course.durationMinutes * 60,
      };
      courses.push(latest);
    }
    if (latest) cards.push(topicCard(latest));
  }
  return { courses, cards };
}

let bundled: Promise<TopicContent> | undefined;

export function bundledTopicContent(): Promise<TopicContent> {
  bundled ??= loadTopicContent(bundledRoot).catch(error => {
    bundled = undefined;
    throw error;
  });
  return bundled;
}

export async function readBundledTopicAsset(id: string, version: string, name: string) {
  if (!courseIdPattern.test(id) || !courseVersionPattern.test(version) || !courseAssetPattern.test(name)) return null;
  const course = (await bundledTopicContent()).courses.find(candidate => candidate.id === id && candidate.version === version);
  const assetPath = '/course-assets/' + id + '/' + version + '/' + name;
  if (!course || !courseAssetPaths(course).includes(assetPath)) return null;
  const folder = join(bundledRoot, id, version, 'assets');
  if (!(await lstat(folder).catch(() => null))?.isDirectory()) return null;
  return readCourseAsset(join(folder, name));
}

export async function readBundledTopicMaterial(id: string, version?: string) {
  const course = (await bundledTopicContent()).courses.findLast(candidate => candidate.id === id && (!version || candidate.version === version));
  if (!course) return null;
  const notes = await open(join(bundledRoot, course.id, course.version, 'AUTHOR-NOTES.md'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let authorNotes: string;
  try {
    const info = await notes.stat();
    const limit = 128 * 1024;
    if (!info.isFile() || info.size > limit) throw new Error('Bundled course notes are unavailable.');
    const bytes = Buffer.alloc(info.size + 1);
    const { bytesRead } = await notes.read(bytes, 0, bytes.length, 0);
    if (bytesRead !== info.size) throw new Error('Bundled course notes changed while reading.');
    authorNotes = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
  } finally {
    await notes.close();
  }
  const assets = new Map<string, CourseAsset>();
  for (const image of courseAssetPaths(course)) {
    const name = image.split('/').at(-1)!;
    const asset = await readBundledTopicAsset(course.id, course.version, name);
    if (!asset) throw new Error('Bundled course image is unavailable.');
    assets.set(name, asset);
  }
  return { course, authorNotes, assets };
}
