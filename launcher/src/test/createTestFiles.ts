// The few TV file calls that the video trial record uses. `broken` makes one of them fail.
export const createTestFiles = (broken?: "write" | "read" | "lost") => {
  const data = new Map<string, string>();
  const filesystem = {
    pathExists: (path: string) => data.has(path) || broken === "read",
    openFile(path: string, mode: "r" | "w") {
      if (broken === (mode === "w" ? "write" : "read") || (mode === "r" && !data.has(path))) {
        throw new Error("file error");
      }
      if (mode === "w" && broken !== "lost") {
        data.set(path, "");
      }
      return {
        close: () => undefined,
        readString: () => data.get(path) as string,
        writeString: (text: string) => {
          if (broken !== "lost") {
            data.set(path, text);
          }
        },
      };
    },
  };
  return { data, filesystem };
};
