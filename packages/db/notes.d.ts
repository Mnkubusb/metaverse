type Client = import("./node_modules/.prisma/client").PrismaClient;

export function isMissingBoardError(err: unknown): boolean;
export function deleteNote(client: Client, id: string, spaceId: string): Promise<boolean>;
