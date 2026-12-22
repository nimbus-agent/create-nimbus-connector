export {
  AUTH_HEADERS_LOCAL,
  type AuthHeadersEntry,
  type RecognizedJsonApiHelpers,
  recognizeJsonApiHelpers,
} from "./fetch-helper/json-api.ts";
export {
  type FetchHelperFields,
  type RecognizedFetchHelper,
  recognizeFetchHelper,
} from "./fetch-helper/read.ts";
export { type RestFetchHelperFields, recognizeRestFetchHelper } from "./fetch-helper/rest-kit.ts";
export { isTextStatement, isThrowGuard } from "./fetch-helper/tail.ts";
export { type RecognizedWriteHelper, recognizeWriteHelper } from "./fetch-helper/write.ts";
