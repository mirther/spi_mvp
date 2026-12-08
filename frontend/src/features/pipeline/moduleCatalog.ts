import segyInDefinition from "../../modules/definitions/segyin.json";
import segyOutDefinition from "../../modules/definitions/segyout.json";
import type { ModuleDefinition } from "../../shared/types";

export const moduleDefinitions: ModuleDefinition[] = [
  segyInDefinition as ModuleDefinition,
  segyOutDefinition as ModuleDefinition,
];
