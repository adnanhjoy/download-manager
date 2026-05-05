import swaggerJSDoc from "swagger-jsdoc";
import { fileURLToPath } from "url";
import path from "path";
import { downloadSwagger } from "../app/modules/download/download.swagger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const swaggerDefinition = {
  openapi: "3.0.0",
  info: {
    title: "My App API",
    version: "1.0.0",
    description: "API documentation for My App",
    contact: {
      name: "API Support",
      email: "adnanwebdevs@gmail.com",
    },
  },
  servers: [
    {
      url: "http://localhost:5000/api/v1",
      description: "Development server",
    },
    {
      url: "https://api.example.com/api/v1",
      description: "Production server",
    },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
        description: "Enter your Bearer token",
      },
    },
  },

  // global security
  security: [
    {
      bearerAuth: [],
    },
  ],
  tags: [
    {
      name: "User",
      description: "User management endpoints",
    },
    {
      name: "Auth",
      description: "Auth management endpoints",
    },
    {
      name: "Blog",
      description: "Blog management endpoints",
    },
    {
      name: "Download",
      description: "Video download endpoints",
    },
  ],
};

const options = {
  definition: swaggerDefinition,
  apis: [
    path.resolve(__dirname, "../app/modules/**/*.routes.ts"),
    path.resolve(__dirname, "../app/modules/**/*.swagger.ts"),
  ],
};

const swaggerSpec = swaggerJSDoc(options) as { paths?: Record<string, unknown> };

// Merge download swagger paths
if (swaggerSpec.paths) {
  swaggerSpec.paths = { ...swaggerSpec.paths, ...downloadSwagger };
}

export default swaggerSpec;

export const swaggerUIOptions = {
  explorer: true,
  customCss: `
    .swagger-ui .topbar { display: none }
    .swagger-ui .info { margin: 20px 0; }
  `,
  customSiteTitle: "My App API Docs",
  customfavIcon: "/assets/favicon.ico",
  swaggerOptions: {
    persistAuthorization: true,
    displayRequestDuration: true,
  },
};
