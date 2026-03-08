import { Task, TaskHandler } from "../TaskHandler";
import { PenpotUtils } from "../PenpotUtils.ts";
import type { Shape } from "@penpot/plugin-types";

export interface GetDocumentContextParams {
    /** Scope of context: overview (lightweight), full (current page structure), selection, page, or shape */
    scope?: "overview" | "full" | "selection" | "page" | "shape";
    /** Page ID when scope is "page" */
    pageId?: string;
    /** Shape ID when scope is "shape" */
    shapeId?: string;
    /** Max depth for shape structure (default: 4 for full, 2 for overview) */
    maxDepth?: number;
}

/**
 * Task handler that returns document context (pages, layers, selection, shape structure)
 * for the LLM to understand the current Penpot design state.
 */
export class GetDocumentContextTaskHandler extends TaskHandler<GetDocumentContextParams> {
    readonly taskType = "getDocumentContext";

    async handle(task: Task<GetDocumentContextParams>): Promise<void> {
        const params = task.params ?? {};
        const scope = params.scope ?? "overview";
        const maxDepth = params.maxDepth ?? (scope === "overview" ? 2 : 4);

        try {
            if (!penpot.currentFile) {
                task.sendSuccess({
                    error: "No file open",
                    pages: [],
                    currentPage: null,
                    selection: [],
                    structure: null,
                });
                return;
            }

            const pages = PenpotUtils.getPages();
            const currentPage = penpot.currentPage
                ? { id: penpot.currentPage.id, name: penpot.currentPage.name }
                : null;

            const selection = penpot.selection
                ? penpot.selection.map((s) => this.shapeSummary(s))
                : [];

            let structure: object | null = null;

            if (scope === "overview") {
                structure = penpot.root
                    ? PenpotUtils.shapeStructure(penpot.root, maxDepth)
                    : null;
            } else if (scope === "full" && penpot.root) {
                structure = PenpotUtils.shapeStructure(penpot.root, maxDepth);
            } else if (scope === "selection" && penpot.selection?.length) {
                structure = penpot.selection.map((s) =>
                    PenpotUtils.shapeStructure(s, maxDepth)
                );
            } else if (scope === "page" && params.pageId) {
                const page = PenpotUtils.getPageById(params.pageId);
                if (page?.root) {
                    structure = PenpotUtils.shapeStructure(page.root, maxDepth);
                }
            } else if (scope === "shape" && params.shapeId) {
                const shape = PenpotUtils.findShapeById(params.shapeId);
                if (shape) {
                    structure = PenpotUtils.shapeStructure(shape, maxDepth);
                }
            }
            // Fallback: use current page root when scope-specific logic didn't set structure
            if (structure === null && penpot.root) {
                structure = PenpotUtils.shapeStructure(penpot.root, maxDepth);
            }

            task.sendSuccess({
                pages,
                currentPage,
                selection,
                structure,
                scope,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            task.sendError(`Failed to get document context: ${msg}`);
        }
    }

    private shapeSummary(shape: Shape): { id: string; name: string; type: string; bounds?: { x: number; y: number; width: number; height: number } } {
        const summary: any = { id: shape.id, name: shape.name, type: shape.type };
        if (shape.bounds) {
            summary.bounds = {
                x: shape.bounds.x,
                y: shape.bounds.y,
                width: shape.bounds.width,
                height: shape.bounds.height,
            };
        }
        return summary;
    }
}
