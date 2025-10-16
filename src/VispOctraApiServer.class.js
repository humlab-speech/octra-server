import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import { MongoClient } from 'mongodb';
import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';
import Logger from "./Logger.class.js";
import { nanoid } from 'nanoid';
import crypto from 'crypto';
import { parseFile } from 'music-metadata';
import fs from 'fs';
import { 
    AccountDto,
    AccountProjectRoleDto,
    ProjectDto, 
    TaskDto, 
    RoleDto,
    ToolConfigurationDto,
    ToolConfigurationAssetDto,
    TaskInputOutputDto,
    ProjectDtoStatistics,
    ProjectDtoTasksStatistics,
    ProjectDtoStatusStatistics,
    ProjectRoleDto,
    ProjectAccessRights,
    AccountProjectRoleDto2,
    OCBAudioFileMetaData,
    OCBAudioFileMetaDataDuration
} from "@octra/api-types";

/*
Enter into the browser:
http://localhost:5321/visp-task/project/uz79uprps9osn3lz86jgo/session/kOtJ7gZl1Orydhp-0dPHf/bundle/same-goddamn-file.wav

Or:
https://octra.visp.local/visp-task/project/uz79uprps9osn3lz86jgo/session/kOtJ7gZl1Orydhp-0dPHf/bundle/same-goddamn-file.wav
*/

dotenv.config();

const appName = "VISP Octra API server";
const appVersion = "1.0.0";

const hardcodedUser = {
    id: "user-12345",
    username: "testuser",
    email: "email@test.com",
    password: "Test123", // In production, never store plain text passwords
    first_name: "Test",
    last_name: "User",
    locale: "sv-SE",
    timezone: "Europe/Stockholm",
    systemRole: true,
    projectRoles: true,
    last_login: new Date().toISOString()
  };

export default class VispOctraApiServer {
    constructor() {
        this.appName = appName;
        this.appVersion = appVersion;
        console.log(this.appName+" "+this.appVersion);

        if(!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not defined");
        }

        this.server = null;
        this.serverPort = process.env.PORT || 80;
        this.logger = new Logger();

        this.expressApp = express();
        this.expressApp.use(cors());
        this.expressApp.use(bodyParser.json());

        this.setupMongoDb().then(() => {
            this.logger.log('Connected to MongoDB');
            this.setupEndpoints();
        });
        
    }

    setupEndpoints() {
        this.expressApp.all(/.*/, (req, res, next) => {
            this.logger.log("Request: "+req.method+" "+req.path);
            next();
            res.addListener("close", () => {});
        });

        this.expressApp.get('/version', async (req, res) => {
            let versionInfo = {
                app: appName,
                version: appVersion
            }
            res.send(JSON.stringify(versionInfo, null, 2));
        });

        this.expressApp.get('/visp/project/:projectId', this.getOctraProject.bind(this));
        this.expressApp.post('/visp/task', this.createVispTask.bind(this));
        this.expressApp.get('/accounts/me', this.getUserInfo.bind(this));
        this.expressApp.post('/auth/login', this.loginUser.bind(this));
        this.expressApp.get('/projects', this.getProjectList.bind(this));
        /*
        this.expressApp.get('/projects/:projectId', async (req, res) => {
            let project = await this.getProjectById(req.params.projectId);
            res.send(JSON.stringify(project, null, 2));
        });
        */
        this.expressApp.get('/projects/:projectId', async (req, res) => {
            let project = await this.getOctraProject(req.params.projectId);
            res.send(JSON.stringify(project, null, 2));
        });

        //this.expressApp.put('/projects/:projectId/tasks/:bundleId/start', this.startProjectTask.bind(this)); //This is a NON-STANDARD endpoint according to the Octra API
        this.expressApp.get('/app/properties', this.getAppProperties.bind(this));
        //this.expressApp.get('/file/:taskId', this.getBundleFileByTaskId.bind(this));
        //this.expressApp.put('/projects/:projectSessionBundle/tasks/start', this.startProjectTask.bind(this));
        //this.expressApp.put('/projects/:vispTaskId/tasks/start', this.startTask.bind(this));
        this.expressApp.put('/projects/:projectId/tasks/start', this.getOctraTask.bind(this));
        



        //http://localhost:3000/projects/uz79uprps9osn3lz86jgo.kOtJ7gZl1Orydhp-0dPHf.prompt_1.wav/tasks/12345/continue
        this.expressApp.put('/projects/:projectSessionBundle/tasks/:userId/continue', this.continueProjectTask.bind(this));
        this.expressApp.get('/file/:filename', this.getBundleFile.bind(this));
        
    }

    async getBundleFile(req, res) {
        const filename = req.params.filename; // Get filename from request parameter
        console.log(`Fetching file: ${filename}`);
        
        // Construct the proper path from the filename parameter
        const localFilePath = "/repositories/";
        let filePath = `${localFilePath}${filename}`;
        filePath = "/repositories/uz79uprps9osn3lz86jgo/Data/VISP_emuDB/Session 2_ses/same-goddamn-file_bndl/same-goddamn-file.wav";
        
        // Check if file exists
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: `File ${filename} not found at path ${filePath}` });
        }
        
        // Determine content type based on file extension
        const ext = filename.split('.').pop().toLowerCase();
        const contentType = ext === 'wav' ? 'audio/wav' : 'application/octet-stream';
        
        // Set appropriate headers
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        
        // Get file size for Content-Length header
        const stat = fs.statSync(filePath);
        res.setHeader('Content-Length', stat.size);
        
        // Create read stream and pipe to response
        const readStream = fs.createReadStream(filePath);
        readStream.pipe(res);
        
        // Error handling
        readStream.on("error", (err) => {
            console.error("Error reading file:", err);
            // Only send error if headers haven't been sent yet
            if (!res.headersSent) {
                res.status(500).json({ error: "Error reading file" });
            }
        });
    }



    async createVispTask(req, res) {
        const projectId = req.body.projectId;
        const sessionId = req.body.sessionId;
        const bundleId = req.body.bundleId;

        // Validate input
        if (!sessionId || !bundleId || !projectId) {
            return res.status(400).send("Invalid input");
        }

        //generate a vispTaskId (random alphanumeric string of 16 characters)
        const vispTaskId = nanoid(16);

        let vispTask = {
            id: vispTaskId,
            projectId: projectId,
            sessionId: sessionId,
            bundleId: bundleId,
            worker_id: hardcodedUser.id,
            worker_username: hardcodedUser.username,
            creationdate: new Date().toISOString(),
            updatedate: new Date().toISOString(),
        };

        //insert into mongoDB "tasks" collection
        const collection = this.mongo.collection('visp_tasks');
        await collection.insertOne(vispTask);

        res.send(JSON.stringify(vispTask, null, 2));
    }

    async getAppProperties(req, res) {
        let properties = {
            "registrations": false,
            "reset_password": false,
            "authentications": [
                "local",
                "shibboleth"
            ],
            "shutdown": false,
            "send_feedback": false,
            "email_notification": true,
            "maintenance": {
                "enabled": true,
                "backup": {
                "lastBackup": "2022-09-21T12:00.000Z",
                "enabled": true,
                "status": {},
                "backupRecommended": true,
                "schedule": {
                    "cron": "string",
                    "remind": "string"
                }
                }
            },
            "support": {
                "admin_email": "support@humlab.umu.se",
                "manual_url": "https://clarin.phonetik.uni-muenchen.de/apps/octra/manuals/octra-backend/"
            },
            "defaults": {
                "batch_session": "2d",
                "download_package_expiration": "1d"
            },
            "legals": {
                "imprint_url": "string",
                "tos_url": "string",
                "privacy_url": "string"
            },
            "server": {
                "uuid": "",
            }
        }
        res.send(JSON.stringify(properties, null, 2));
    }

    async getUserInfo(req, res) {

        let account = new AccountDto();
        account.id = hardcodedUser.id;
        account.email = hardcodedUser.email;
        account.first_name = hardcodedUser.first_name;
        account.last_name = hardcodedUser.last_name;
        account.username = hardcodedUser.username;
        account.locale = hardcodedUser.locale;
        account.timezone = hardcodedUser.timezone;
        account.loginmethod = 'local';
        account.email_verified = true;

        let projectRole = new AccountProjectRoleDto();
        projectRole.scope = 'project';
        projectRole.project_id = '46';
        projectRole.valid_startdate = null;
        projectRole.role = 'transcriber';

        let returnData = account;
        returnData.systemRole = {
                "label": "user",
                "i18n": {
                    "de": {
                        "singular": "Nutzer",
                        "plural": "Nutzer"
                    },
                    "en": {
                        "singular": "User",
                        "plural": "Users"
                    }
                },
                "badge": {
                    "backgroundColor": "aliceblue",
                    "border": "1px solid gray",
                    "color": "#000000"
                }
            };
        returnData.projectRoles = [projectRole];

        res.send(JSON.stringify(returnData, null, 2));
    }

    async loginUser(req, res) {
        const { type, usernameOrEmail, password, useCookies } = req.body;
    
        if (!type) {
            return res.status(400).json({ error: 'Authentication type is required.' });
        }
    
        if (type === 'local') {
            if (!usernameOrEmail) {
                return res.status(400).json({ error: 'Username/email is required for local authentication.' });
            }
    
            // Check if the provided username/email matches the hardcoded user
            // For the new payload format, we don't require password for visp-user
            if (usernameOrEmail === 'visp-user' || 
                usernameOrEmail === hardcodedUser.username || 
                usernameOrEmail === hardcodedUser.email) {
                
                // If password is provided, validate it; otherwise allow visp-user through
                if (password && password !== hardcodedUser.password) {
                    return res.status(401).json({ error: 'Invalid credentials.' });
                }
                
                // Generate JWT tokens
                const accessToken = jwt.sign(
                    { userId: hardcodedUser.id, username: hardcodedUser.username },
                    process.env.JWT_SECRET,
                    { expiresIn: '2h' }
                );
    
                const me = {
                    id: hardcodedUser.id,
                    email: hardcodedUser.email,
                    loginmethod: 'local',
                    email_verified: hardcodedUser.email,
                    first_name: hardcodedUser.first_name,
                    last_name: hardcodedUser.last_name,
                    username: hardcodedUser.username,
                    locale: hardcodedUser.locale,
                    timezone: hardcodedUser.timezone,
                    systemRole: hardcodedUser.systemRole,
                    projectRoles: hardcodedUser.projectRoles,
                    last_login: new Date().toISOString()
                };
    
                const response = {
                    accessToken,
                    me
                };

                // Handle cookies if requested
                if (useCookies) {
                    res.cookie('accessToken', accessToken, { 
                        httpOnly: true, 
                        secure: process.env.NODE_ENV === 'production',
                        maxAge: 3600000 // 1 hour
                    });
                }
    
                return res.json(response);
            } else {
                return res.status(401).json({ error: 'Invalid credentials.' });
            }
        } else if (type === 'shibboleth') {
            // Placeholder for Shibboleth authentication
            return res.status(501).json({ error: 'Shibboleth authentication is not implemented in this example.' });
        } else {
            return res.status(400).json({ error: 'Invalid authentication type.' });
        }
    }

    async getOctraProject(req, res) {
        const projectId = req.params.projectId;
        let project = new ProjectDto();
        project.id = projectId;
        project.creationdate = new Date().toISOString();
        project.updatedate = new Date().toISOString();
        project.name = "Test Project from Octra API";
        project.active = true;
        project.visibility = "public";
        project.shortname = "test-project-from-octra-api";
        project.priority = 0;
        project.description = "This is a test project created from the Octra API";
        project.public_description = "This is a public description of the test project created from the Octra API";

        project.roles = [];
        let projectRole = new ProjectRoleDto();
        projectRole.account_id = "user-12345";
        projectRole.roles = [];
        let role = new AccountProjectRoleDto2();
        role.valid_startdate = "2024-12-25T14:30:00Z";
        role.valid_enddate = "2025-12-25T14:30:00Z";
        role.id = "transcriber";
        role.label = "Transcriber";
        projectRole.roles.push(role);
        projectRole.first_name = "Test";
        projectRole.last_name = "User";
        projectRole.username = "testuser";

        project.roles.push(projectRole);

        project.statistics = new ProjectDtoStatistics();
        project.statistics.status = new ProjectDtoStatusStatistics();
        project.statistics.status.draft = 0;
        project.statistics.status.free = 1; //This needs to be > 0 to show the project in the client
        project.statistics.status.paused = 0;
        project.statistics.status.busy = 0;
        project.statistics.status.finished = 0;
        project.statistics.status.postponed = 0;
        project.statistics.status.failed = 0;
        let taskStats = new ProjectDtoTasksStatistics();
        taskStats.type = "annotation";
        taskStats.status = new ProjectDtoStatusStatistics();
        taskStats.status.draft = 0;
        taskStats.status.free = 1; //This needs to be > 0 to show the project in the client
        taskStats.status.paused = 0;
        taskStats.status.busy = 0;
        taskStats.status.finished = 0;
        taskStats.status.postponed = 0;
        taskStats.status.failed = 0;
        project.statistics.tasks = [taskStats];

        project.access_rights = new ProjectAccessRights();
        project.access_rights.ocb = {
            read: true,
            write: true,
            delete: false
        };
        project.access_rights.acf = {
            manage: true,
            create: true,
            read: true,
            update: true,
            delete: false
        };


        res.send(JSON.stringify(project, null, 2));
    }

    async getProjectById(projectId) {
        // Fetch project from mongoDB "projects" collection by projectId
        const collection = this.mongo.collection('projects');
        const query = { id: projectId };
        const options = {
            projection: { _id: 0, __v: 0 } // Exclude MongoDB internal fields
        };
        const projectData = await collection.findOne(query, options);
        if (!projectData) {
            throw new Error(`Project with ID ${projectId} not found`);
        }

        let project = new ProjectDto();

        project.creationdate = projectData.creationdate;
        project.updatedate = projectData.updatedate;
        project.startdate = projectData.startdate;
        project.enddate = projectData.enddate;
        project.id = projectData.id;
        project.name = projectData.name;
        project.active = projectData.active;
        project.visibility = projectData.visibility;
        project.shortname = projectData.shortname;
        project.priority = projectData.priority;
        project.description = projectData.description;
        project.public_description = projectData.public_description;
        
        let projectRole = new RoleDto();
        projectRole.creationdate = "";
        projectRole.updatedate = "";
        projectRole.label = "";
        projectRole.description = "";
        projectRole.scope = "";
        projectRole.readonly = "";
        projectRole.i18n = "";
        projectRole.badge = "";
        projectRole.id = "";


        project.roles = [projectRole];
        project.statistics = new ProjectDtoStatistics();
        let taskStats = new ProjectDtoTasksStatistics();
        taskStats.type = "annotation";
        taskStats.status = new ProjectDtoStatusStatistics();
        taskStats.status.draft = 0;
        taskStats.status.free = 1; //This needs to be > 0 to show the project in the client
        taskStats.status.paused = 0;
        taskStats.status.busy = 0;
        taskStats.status.finished = 0;
        taskStats.status.postponed = 0;
        taskStats.status.failed = 0;
        project.statistics.tasks = [taskStats];

        project.access_rights = projectData.access_rights;

        return project;
    }

    async getBundleFileByTaskId(req, res) {
        const arg = req.params.taskId; // Get taskId from request parameter

        //taskId is suffixed with ".wav" since the Octra API requires it, but we need to strip this from the taskId
        let taskId = arg.endsWith('.wav') ? arg.slice(0, -4) : arg;

        console.log(`Fetching file for task ID: ${taskId}`);

        const localFilePath = "/repositories/";

        const task = await this.getTaskById(taskId);

        if (!task) {
            throw new Error(`Task with ID ${taskId} not found`);
        }
        // Construct the file path based on projectId and bundleId
        const projectId = task.projectId;

        //fetch the sessionName and bundleName from the project
        const project = await this.getProjectById(projectId);
        if (!project) {
            throw new Error(`Project with ID ${projectId} not found`);
        }
        let sessionName = null;
        let bundleName = null;
        project.sessions.forEach(session => {
            if (session.id === task.sessionId) {
                session.files.forEach(file => {
                    const fileBaseName = file.name.split('.').slice(0, -1).join('.');
                    if (fileBaseName === task.bundleId) {
                        sessionName = session.name;
                        bundleName = fileBaseName; // Use the base name without extension
                    }
                });
            }
        });

        const filePath = `${localFilePath}${projectId}/Data/VISP_emuDB/${sessionName}_ses/${task.bundleId}_bndl/${task.bundleId}.wav`;
        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ error: `File for task ID ${taskId} not found at path ${filePath}` });
        }

        res.setHeader('Content-Type', 'audio/wav');
        res.setHeader('Content-Disposition', `attachment; filename="${task.bundleId}.wav"`);
        const stat = fs.statSync(filePath);
        res.setHeader('Content-Length', stat.size);

        const readStream = fs.createReadStream(filePath);
        readStream.pipe(res);
    }

    async getTaskById(taskId) {
        // Fetch task from mongoDB "tasks" collection by taskId
        const collection = this.mongo.collection('tasks');
        const query = { id: taskId };
        const options = {
            projection: { _id: 0, __v: 0 } // Exclude MongoDB internal fields
        };
        const task = await collection.findOne(query, options);
        if (!task) {
            throw new Error(`Task with ID ${taskId} not found`);
        }
        return task;
    }

    async getWavMetadata(filePath) {
        const metadata = await parseFile(filePath);
        const format = metadata.format;
        return {
            bitRate: format.bitrate, // in bits per second
            sampleRate: format.sampleRate, // in Hz
            container: format.container, // e.g., 'WAVE'
            numberOfChannels: format.numberOfChannels,
            duration: {
                seconds: format.duration,
                samples: format.numberOfSamples // may be undefined for some files
            }
        };
    }

    async continueProjectTask(req, res) {
        const taskData = await this.getTaskById("je8vmH8afAuG04UA");

        const task = new TaskDto();

        /** TaskDto {
        'creationdate': string;
        'updatedate': string;
        'startdate'?: string;
        'enddate'?: string;
        'pid'?: string;
        'orgtext'?: string;
        'assessment'?: string;
        'position': number;
        'status': TaskDtoStatusEnum;
        'code'?: string;
        'tag'?: string;
        'log'?: any;
        'comment'?: string;
        'tool_configuration'?: ToolConfigurationDto;
        'admin_comment'?: string;
        'progress'?: number;
        'worker_id'?: string;
        'worker_username'?: string;
        'worker_type'?: any;
        'previoustask_id'?: string;
        'nexttask_id'?: string;
        'nexttask'?: TaskDto;
        'use_outputs_from_task_id'?: string;
        'inputs': Array<TaskInputOutputDto>;
        'outputs': Array<TaskInputOutputDto>;
        id': string;
     */

        task.creationdate = taskData.creationdate;
        task.updatedate = new Date().toISOString();
        task.startdate = taskData.startdate;
        task.enddate = taskData.enddate;
        task.id = taskData.id;
        task.projectId = taskData.projectId;
        task.sessionId = taskData.sessionId;
        task.bundleId = taskData.bundleId;
        task.status = "BUSY";
        task.worker_id = hardcodedUser.id;
        task.worker_username = hardcodedUser.username;
        task.tool_configuration = taskData.tool_configuration;
        task.inputs = taskData.inputs;
        task.outputs = taskData.outputs;

        res.send(JSON.stringify(task, null, 2));
    }

    async createTask({ projectId, sessionId, bundleId, userId, username }) {
        // Create and fill out a new TaskDto
        const task = new TaskDto();
        const now = new Date().toISOString();

        task.creationdate = now;
        task.updatedate = now;
        task.startdate = now;
        task.enddate = now;
        task.id = nanoid(16);
        task.projectId = projectId;
        task.sessionId = sessionId;
        task.bundleId = bundleId;
        task.status = "BUSY";
        task.worker_id = userId;
        task.worker_username = username;

        // Fill out ToolConfigurationDto as best as possible
        const toolConfig = new ToolConfigurationDto();
        toolConfig.name = "annotation";
        toolConfig.id = this.makeTaskId(projectId, sessionId, bundleId);
        toolConfig.task_type = "annotation";
        toolConfig.assets = [];

        let toolConfigAsset = new ToolConfigurationAssetDto();
        toolConfigAsset.id = "audio-file";
        toolConfigAsset.name = "Audio File";
        toolConfigAsset.filename = bundleId + ".wav";
        toolConfigAsset.mime_type = "audio/wav";
        toolConfig.assets.push(toolConfigAsset);

        toolConfig.standard = true;
        toolConfig.tool_id = 1;
        toolConfig.value = {
            version: "2.0.0",
            logging: { forced: true },
            navigation: { export: true, interfaces: true },
            languages: ["de", "en", "it", "nl", "ko", "zh"],
            interfaces: ["2D-Editor", "Dictaphone Editor", "Linear Editor"],
            octra: {
                validationEnabled: true,
                tools: ["combine-phrases", "cut-audio"],
                sendValidatedTranscriptionOnly: false,
                showOverviewIfTranscriptNotValid: false,
                theme: "shortAudioFiles",
                asrEnabled: true
            }
        };

        task.tool_configuration = toolConfig;

        let taskIO = new TaskInputOutputDto();

        taskIO.id = nanoid(8);
        taskIO.type = "input";
        taskIO.creator_type = "user";
        taskIO.chain_position = 0;
        taskIO.filename = bundleId + ".wav";
        taskIO.directory = `{projects}/project_${projectId}/files`;
        taskIO.url = `http://localhost:3000/file/${bundleId}.wav`;
        taskIO.fileType = "audio/wav";
        taskIO.file_project_id = projectId;


        let audioMetadata = await this.getWavMetadata(`/repositories/${projectId}/Data/VISP_emuDB/Session 2_ses/${bundleId}_bndl/${bundleId}.wav`);

        taskIO.metadata = new OCBAudioFileMetaData();
        taskIO.metadata.bitrate = audioMetadata.bitRate;
        taskIO.metadata.numberOfChannels = audioMetadata.numberOfChannels;
        taskIO.metadata.duration = new OCBAudioFileMetaDataDuration();
        taskIO.metadata.duration.samples = audioMetadata.duration.samples;
        taskIO.metadata.duration.seconds = audioMetadata.duration.seconds;
        taskIO.metadata.sampleRate = audioMetadata.sampleRate;
        taskIO.metadata.container = audioMetadata.container;

        task.inputs = [taskIO];
        task.outputs = [];



        // Fill out other fields as needed

        // Save to MongoDB
        //await this.saveTask(task);

        return task;
    }

    async getVispTask(taskId) {
        // Fetch a task from MongoDB by its id and return as TaskDto
        const collection = this.mongo.collection('tasks');
        const query = { id: taskId };
        const options = { projection: { _id: 0, __v: 0 } };
        const taskData = await collection.findOne(query, options);
        if (!taskData) {
            throw new Error(`Task with ID ${taskId} not found`);
        }
        // Convert plain object to TaskDto instance
        const task = Object.assign(new TaskDto(), taskData);
        return task;
    }

    async saveTask(task) {
        // Save or update a TaskDto in MongoDB
        const collection = this.mongo.collection('tasks');
        const query = { id: task.id };
        const update = { $set: { ...task } };
        const options = { upsert: true };
        await collection.updateOne(query, update, options);
    }

    async startProjectTask(req, res) {
        //projectSessionBundle should be split on the firs two dots (.) to get the projectId, sessionId and bundleId separated out
        let projectAndBundle = req.params.projectSessionBundle;
        let [projectId, sessionId, bundleId] = projectAndBundle.split('.');
        let userId = 1;
        let username = "johan";

        console.log(`Starting task for project ID: ${projectId}, session ID: ${sessionId}, bundle ID: ${bundleId}`);
        
        let taskId = this.makeTaskId(projectId, sessionId, bundleId);

        //get or create task
        let task = null;
        try {
            task = await this.getVispTask(taskId);
            console.log(`Found existing task with ID: ${taskId}`);
        } catch (error) {
            console.log(`No existing task found with ID: ${taskId}, creating a new one.`);
            task = await this.createTask({ projectId, sessionId, bundleId, userId, username });
        }

        res.send(JSON.stringify(task, null, 2));
    }

    async startTask(req, res) {
        const vispTaskId = req.params.vispTaskId;
        const task = await this.getVispTask(vispTaskId);
        const octraTask = await this.createTask({ projectId: task.projectId, sessionId: task.sessionId, bundleId: task.bundleId, userId: hardcodedUser.id, username: hardcodedUser.username });
        if (!task) {
            return res.status(404).json({ error: `Task with ID ${vispTaskId} not found` });
        }

        task.status = "FREE";
        task.startdate = new Date().toISOString();
        task.updatedate = new Date().toISOString();
        await this.saveTask(task);
        res.send(JSON.stringify(octraTask, null, 2));
    }

    async getOctraTask(req, res) {
        const task = await this.createTask({ projectId: req.params.projectId, sessionId: "session1", bundleId: "same-goddamn-file", userId: hardcodedUser.id, username: hardcodedUser.username });
        res.send(JSON.stringify(task, null, 2));
    }

    makeTaskId(projectId, sessionId, bundleId) {
        //generate a unique taskId based on projectId, sessionId and bundleId
        const hash = crypto.createHash('sha256');
        hash.update(`${projectId}-${sessionId}-${bundleId}`);
        return hash.digest('hex').slice(0, 16); // Return first 16 characters of the hash
    }

    async getProjectByIdEndpoint(req, res) {
        let projectId = req.params.projectId;   


        let project = await this.getProjectById(projectId);
        
        res.send(JSON.stringify(project, null, 2));
    }

    readFile(filePath, text = true) {
		let stats = null;
		try {
			stats = fs.statSync(filePath);
		}
		catch(error) {
			this.addLog(error, "error");
			return null;
		}

		if(stats) {
			let options = {}
			if(text) {
				options.encoding = "utf-8";
			}
			let buf = fs.readFileSync(filePath, options);
			return buf;
		}
	}

    async getProjectList(req, res) {
        let { manageable, start, representation, order, order_by } = req.query;

        let projectList = []; //should be a list of ProjectDtos

        //fetch projets from mongoDB "projects" collection
        const collection = this.mongo.collection('projects');
        const query = {};
        const options = {
            sort: { creationdate: -1 },
            projection: { _id: 0, __v: 0 }
        };

        const cursor = collection.find(query, options);
        await cursor.forEach((doc) => {

            let fakeDate = new Date().toISOString();

            let description = "No description available";

            let octraProject = new ProjectDto();

            octraProject.creationdate = fakeDate;
            octraProject.updatedate = fakeDate;
            octraProject.id = doc.id;
            octraProject.name = doc.name;
            octraProject.active = true;
            octraProject.visibility = "public";
            octraProject.shortname = doc.slug;
            octraProject.priority = 0;
            octraProject.description = description;
            octraProject.public_description = description;
            octraProject.roles = [];
            octraProject.statistics = {
                status: {
                    draft: 0,
                    free: 0,
                    paused: 0,
                    busy: 0,
                    finished: 0,
                    postponed: 0,
                    failed: 0
                },
                tasks: [
                    {
                        type: "annotation",
                        status: {
                            draft: 0,
                            free: 1,
                            paused: 0,
                            busy: 0,
                            finished: 0,
                            postponed: 0,
                            failed: 0
                        }
                    }
                ]
            };
            octraProject.access_rights = {
                ocb: {
                    accounts: {
                        personal: {
                            username: "r",
                            email: "r",
                            gender: "r",
                            firstname: "r",
                            lastname: "r",
                            organization: "r",
                            age: "r",
                            address: "r",
                            address_details: "r",
                            phone: "r",
                            town: "r",
                            postcode: "r",
                            state: "r",
                            country: "r",
                            locale: "r",
                            timezone: "r"
                        }
                    }
                },
                acf: {}
            };

            /*
            octraProject = {
                creationdate: fakeDate,
                updatedate: fakeDate,
                id: doc.id,
                name: doc.name,
                active: true,
                visibility: "public",
                shortname: doc.slug,
                priority: 0,
                description: description,
                public_description: description,
                roles: [],
                "statistics": {
                    "status": {
                        "draft": 0,
                        "free": 0,
                        "paused": 0,
                        "busy": 0,
                        "finished": 0,
                        "postponed": 0,
                        "failed": 0
                    },
                    "tasks": [
                    {
                        "type": "annotation", //Needs to be "annotation" to show the project in the client
                        "status": {
                            "draft": 0,
                            "free": 1, //This needs to be > 0 to show the project in the client
                            "paused": 0,
                            "busy": 0,
                            "finished": 0,
                            "postponed": 0,
                            "failed": 0
                        }
                    }
                    ]
                },
                "access_rights": {
                    "ocb": {
                        "accounts": {
                            "personal": {
                                "username": "r",
                                "email": "r",
                                "gender": "r",
                                "firstname": "r",
                                "lastname": "r",
                                "organization": "r",
                                "age": "r",
                                "address": "r",
                                "address details": "r",
                                "phone": "r",
                                "town": "r",
                                "postcode": "r",
                                "state": "r",
                                "country": "r",
                                "locale": "r",
                                "timezone": "r"
                            }
                        }
                    },
                    "acf": {}
                }
            };
            */

            projectList.push(octraProject);
        });
        cursor.close();
        let projectsResponse = {
            "list": projectList,
            "type": representation || "page",
            "current": {
                "label": representation || "page",
                "start": start || 0,
                "length": projectList.length,
            },
            "maxCount": projectList.length,
        }

        res.send(JSON.stringify(projectsResponse, null, 2));
    }

    async setupMongoDb() {
        const mongoUrl = 'mongodb://root:'+process.env.MONGO_ROOT_PASSWORD+'@mongo:27017/visp?authSource=admin';
        this.mongoClient = new MongoClient(mongoUrl);
        await this.mongoClient.connect();
        this.mongo = this.mongoClient.db(process.env.MONGO_DB);
    }

    run() {
        this.server = this.expressApp.listen(this.serverPort, () => {
			process.on('SIGTERM', () => {
				this.logger.log('SIGTERM signal received: closing server')
				this.server.close(() => {
					this.logger.log('Shutdown');
				});
			});
			this.logger.log(`Server listening on port ${this.serverPort}`);
		});
    }
}