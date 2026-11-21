const mongoose = require('mongoose');

const bulletSchema = new mongoose.Schema({
  // 服务端按条目顺序生成，保存后复用时不重建。
  id: { type: String },
  // 本次展示与 Agent 事实正文的权威来源。
  text: { type: String },
  // 指向同一 Resume 的 rawText 行号（1 基）。
  sourceLineIds: [{ type: Number }],
}, { _id: false });

const resumeSchema = new mongoose.Schema({
  retentionVersion: { type: Number, default: 0 },
  userId: { type: String, index: true },
  rawText: { type: String, required: true },
  // 解析器版本，用于识别新数据；旧简历没有该字段。
  parserVersion: { type: String, default: '' },
  parsed: {
    // 个人信息（可选）
    personalInfo: {
      name: { type: String, default: '' },
      phone: { type: String, default: '' },
      email: { type: String, default: '' },
    },
    // 教育背景
    education: [{
      school: { type: String },
      major: { type: String },
      degree: { type: String },
      period: { type: String },
      description: { type: String },
    }],
    // 个人评价（独立板块，不进入工作经历）
    summary: { type: String, default: '' },
    // 工作与实习经历
    experience: [{
      company: { type: String },
      position: { type: String },
      period: { type: String },
      description: { type: String },
      highlights: [{ type: String }],
      bullets: [bulletSchema],
    }],
    // 项目经历
    projects: [{
      name: { type: String },
      role: { type: String },
      period: { type: String },
      description: { type: String },
      highlights: [{ type: String }],
      bullets: [bulletSchema],
    }],
    // 技能
    skills: [{ type: String }],
    // 证书/语言
    certifications: [{ type: String }],
    // 校园经历、竞赛、兴趣爱好等其他内容，仅展示，不作为工作事实
    otherSections: [{
      title: { type: String },
      content: { type: String },
    }],
  },
  createdAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Resume', resumeSchema);
