// The old "imagekit" package is gone. Files that only import its *type* keep working:
// this describes the small part of it the gallery uses. The real work is in lib/imagekit.ts.
declare module 'imagekit' {
  type IKListed = {
    fileId: string;
    name: string;
    filePath: string;
    fileType: string;
    type?: string;
    folderPath?: string;
    mime?: string;
    size?: number;
    width?: number;
    height?: number;
    createdAt?: string;
    updatedAt?: string;
    url?: string;
    thumbnail?: string;
    tags?: string[] | null;
  };

  export default class ImageKit {
    listFiles(options: unknown): Promise<IKListed[]>;
    url(options: unknown): string;
  }
}