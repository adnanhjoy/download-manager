export const downloadSwagger = {
  "/download/info": {
    get: {
      tags: ["Download"],
      summary: "Get video information",
      parameters: [
        {
          name: "url",
          in: "query",
          required: true,
          schema: { type: "string" },
          description: "Video URL",
        },
      ],
      responses: {
        200: {
          description: "Video info retrieved successfully",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  success: { type: "boolean" },
                  statusCode: { type: "number" },
                  message: { type: "string" },
                  data: {
                    type: "object",
                    properties: {
                      title: { type: "string" },
                      thumbnail: { type: "string" },
                      duration: { type: "number" },
                      formats: {
                        type: "array",
                        items: {
                          type: "object",
                          properties: {
                            formatId: { type: "string" },
                            ext: { type: "string" },
                            resolution: { type: "string" },
                            fps: { type: "number" },
                            filesize: { type: "number" },
                            quality: { type: "string" },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
        400: { description: "Bad request" },
        429: { description: "Too many requests" },
      },
    },
  },
  "/download": {
    post: {
      tags: ["Download"],
      summary: "Download video",
      requestBody: {
        required: true,
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                url: { type: "string" },
                format: { type: "string" },
              },
              required: ["url", "format"],
            },
          },
        },
      },
      responses: {
        200: {
          description: "Video downloaded successfully",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  success: { type: "boolean" },
                  statusCode: { type: "number" },
                  message: { type: "string" },
                  data: {
                    type: "object",
                    properties: {
                      filename: { type: "string" },
                      downloadUrl: { type: "string" },
                      title: { type: "string" },
                      ext: { type: "string" },
                      filesize: { type: "number" },
                    },
                  },
                },
              },
            },
          },
        },
        400: { description: "Bad request" },
        429: { description: "Too many requests" },
      },
    },
  },
  "/download/health": {
    get: {
      tags: ["Download"],
      summary: "Health check",
      responses: {
        200: {
          description: "Server is healthy",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  success: { type: "boolean" },
                  statusCode: { type: "number" },
                  message: { type: "string" },
                  data: {
                    type: "object",
                    properties: {
                      status: { type: "string" },
                      timestamp: { type: "string" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};
