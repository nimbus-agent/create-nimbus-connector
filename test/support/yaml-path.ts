/** Whether a path names a YAML file, under either extension. */
export const isYaml = (path: string): boolean => path.endsWith(".yml") || path.endsWith(".yaml");
