import mongoose from "mongoose";
import Conversation from "../models/conversation.js";
import Message from "../models/message.js";

class ChatService {
  static instance = null;

  static getInstance() {
    if (!ChatService.instance) {
      ChatService.instance = new ChatService();
    }
    return ChatService.instance;
  }

  // Create or get existing conversation
  async getOrCreateConversation(educatorId, adminId) {
    try {
      // Check if conversation already exists
      let conversation = await Conversation.findByParticipants(
        educatorId,
        adminId
      );

      if (conversation) {
        return conversation;
      }

      // Create new conversation
      conversation = new Conversation({
        participants: [
          { userId: educatorId, userType: "Educator" },
          { userId: adminId, userType: "Admin" },
        ],
        conversationType: "admin_educator",
        isActive: true,
      });

      await conversation.save();

      // Populate participants
      await conversation.populate([
        {
          path: "participants.userId",
          select: "fullName username email profilePicture image",
        },
      ]);

      return conversation;
    } catch (error) {
      console.error("Error creating/getting conversation:", error);
      throw error;
    }
  }

  // Send a message
  async sendMessage(
    conversationId,
    senderId,
    senderType,
    receiverId,
    receiverType,
    content,
    messageType = "text",
    attachments = []
  ) {
    try {
      const message = new Message({
        conversationId,
        sender: {
          userId: senderId,
          userType: senderType,
        },
        receiver: {
          userId: receiverId,
          userType: receiverType,
        },
        content,
        messageType,
        attachments,
      });

      await message.save();

      // Populate sender and receiver
      await message.populate([
        {
          path: "sender.userId",
          select: "fullName username email profilePicture image",
        },
        {
          path: "receiver.userId",
          select: "fullName username email profilePicture image",
        },
      ]);

      return message;
    } catch (error) {
      console.error("Error sending message:", error);
      throw error;
    }
  }

  // Get messages for a conversation
  async getMessages(conversationId, page = 1, limit = 50) {
    try {
      return await Message.findByConversation(conversationId, page, limit);
    } catch (error) {
      console.error("Error fetching messages:", error);
      throw error;
    }
  }

  // Mark message as read
  async markAsRead(messageId, userId) {
    try {
      const message = await Message.findById(messageId);

      if (!message) {
        throw new Error("Message not found");
      }

      // Only receiver can mark as read
      if (message.receiver.userId.toString() !== userId.toString()) {
        throw new Error("Only the receiver can mark message as read");
      }

      await message.markAsRead();

      return message;
    } catch (error) {
      console.error("Error marking message as read:", error);
      throw error;
    }
  }

  // Mark all messages in conversation as read
  async markAllAsReadInConversation(conversationId, userId) {
    try {
      await Message.markAllAsReadInConversation(conversationId, userId);
    } catch (error) {
      console.error("Error marking all messages as read:", error);
      throw error;
    }
  }

  // Get unread count for a user
  async getUnreadCount(userId, userType) {
    try {
      return await Message.getUnreadCount(userId, userType);
    } catch (error) {
      console.error("Error getting unread count:", error);
      throw error;
    }
  }

  // Get conversations for a user
  async getUserConversations(userId, userType) {
    try {
      const conversations = await Conversation.findByUserId(userId, userType);

      // Add unread count for each conversation (single aggregate)
      const unreadAgg = conversations.length
        ? await Message.aggregate([
            {
              $match: {
                conversationId: { $in: conversations.map((c) => c._id) },
                "receiver.userId": new mongoose.Types.ObjectId(String(userId)),
                isRead: false,
              },
            },
            { $group: { _id: "$conversationId", count: { $sum: 1 } } },
          ])
        : [];
      const unreadMap = new Map(
        unreadAgg.map((u) => [String(u._id), u.count])
      );
      const conversationsWithUnread = conversations.map((conv) => ({
        ...conv.toObject(),
        unreadCount: unreadMap.get(String(conv._id)) || 0,
      }));

      return conversationsWithUnread;
    } catch (error) {
      console.error("Error fetching user conversations:", error);
      throw error;
    }
  }
}

export default ChatService;
