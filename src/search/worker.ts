import { type SearchDoc, type SearchHit, SearchIndex } from "./searchIndex";

export type SearchRequest =
  | { type: "reset" }
  | { type: "apply"; put: SearchDoc[]; remove: string[] }
  | { type: "search"; id: number; query: string };

export type SearchResponse =
  | { type: "applied" }
  | { type: "hits"; id: number; hits: SearchHit[] };

let index = new SearchIndex();

function reply(response: SearchResponse): void {
  self.postMessage(response);
}

self.addEventListener("message", (event: MessageEvent<SearchRequest>) => {
  const request = event.data;
  switch (request.type) {
    case "reset":
      index = new SearchIndex();
      break;
    case "apply":
      index.apply(request.put, request.remove);
      reply({ type: "applied" });
      break;
    case "search":
      reply({
        type: "hits",
        id: request.id,
        hits: index.search(request.query),
      });
      break;
  }
});
