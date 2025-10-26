const express = require('express');
const app = express();
const mongoose = require('mongoose');
const userModel = require("./models/user");
const postModel = require("./models/post");
const cookieParser = require('cookie-parser');  // Add this line
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const multerconfig = require('./config/multerconfig');
const path = require('path');

app.set('view engine', 'ejs');
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
    res.render("index");
});

app.post('/register' , async (req , res) => { 
    try {
        let { username, name, age, email, password } = req.body;

        let user = await userModel.findOne({email});
        if(user) return res.status(500).send("User already exists");

        bcrypt.genSalt(10 , (err , salt) =>{
            if(err) return res.status(500).send("Error generating salt");
            
            bcrypt.hash(password , salt , async(err , hash) =>{
                if(err) return res.status(500).send("Error hashing password");
                
                try {
                    let user = await userModel.create({
                        username,
                        name,
                        age,
                        email,
                        password : hash, 
                    })
                    
                    let token = jwt.sign({email : email , userid : user._id} , 'secret' , (err , token) =>{
                        if(err) return res.status(500).send("Error creating token");
                        res.cookie('token' , token , {httpOnly : true});
                        res.redirect('/login');
                    })
                } catch(createError) {
                    res.status(500).send("Error creating user: " + createError.message);
                }
            })
        })
    } catch(error) {
        res.status(500).send("Server error: " + error.message);
    }
})

app.post('/login' , async (req , res) => { 
    let {email, password } = req.body;

    let user = await userModel.findOne({email});
    if(!user) return res.status(500).send("Something went wrong");

    bcrypt.compare(password , user.password , (err , result) =>{
        if(result){
            let token = jwt.sign({email : email , userid : user._id} , 'secret' , (err , token) =>{
                if(err) return res.status(500).send("Error creating token");
                res.cookie('token' , token , {httpOnly : true});
                res.redirect('/profile');
            });
        } 
        else res.status(500).send("Something went wrong");
    })
})  

app.get('/profile', isLoggedIn, async (req, res) => {
    try {
        const user = await userModel.findById(req.user.userid)
            .populate('posts')
            .exec();
        res.render("profile", { user: user });
    } catch (error) {
        res.status(500).send("Error loading profile: " + error.message);
    }
});

app.post('/post', isLoggedIn, async (req, res) => {
    try {
        const { content } = req.body;
        const userId = req.user.userid;
        
        const post = await postModel.create({
            user: userId,
            content: content
        });
        
        // Add post to user's posts array
        await userModel.findByIdAndUpdate(userId, {
            $push: { posts: post._id }
        });
        
        res.redirect('/profile');
    } catch (error) {
        res.status(500).send("Error creating post: " + error.message);
    }
});


app.get('/login' , (req , res) => { 
    res.render("login");
})

app.get('/logout' , (req , res) => { 
    res.clearCookie('token' , "");
    res.redirect("/login");
});

function isLoggedIn(req, res, next) { 
    const token = req.cookies.token;
    
    // Check if token exists
    if (!token) {
        return res.redirect("/login");
    }
    
    try {
        // Verify the token
        let data = jwt.verify(token, 'secret');
        req.user = data;
        next();
    } catch (error) {
        // If token is invalid, redirect to login
        console.log("JWT Error:", error.message);
        res.redirect("/login");
    }
}
app.post('/like/:postId', isLoggedIn, async (req, res) => {
    try {
        const postId = req.params.postId;
        const userId = req.user.userid;
        
        const post = await postModel.findById(postId);
        const alreadyLiked = post.likes.includes(userId);
        
        if (alreadyLiked) {
            await postModel.findByIdAndUpdate(postId, {
                $pull: { likes: userId }
            });
        } else {
            await postModel.findByIdAndUpdate(postId, {
                $push: { likes: userId }
            });
        }
        
        res.redirect('/profile');
    } catch (error) {
        res.status(500).send("Error liking post: " + error.message);
    }
});
app.post('/edit/:postId', isLoggedIn, async (req, res) => {
    try {
        const postId = req.params.postId;
        const { content } = req.body;
        
        // Check if user owns this post
        const post = await postModel.findById(postId);
        if (post.user.toString() !== req.user.userid) {
            return res.status(403).send("You can only edit your own posts");
        }
        
        await postModel.findByIdAndUpdate(postId, { content });
        res.redirect('/profile');
    } catch (error) {
        res.status(500).send("Error editing post: " + error.message);
    }
});
app.get('/edit/:postId', isLoggedIn, async (req, res) => {
    try {
        const postId = req.params.postId;
        const post = await postModel.findById(postId);
        
        // Check if user owns this post
        if (post.user.toString() !== req.user.userid) {
            return res.status(403).send("You can only edit your own posts");
        }
        
        res.render('edit', { post: post });
    } catch (error) {
        res.status(500).send("Error loading post: " + error.message);
    }
});

app.post("/upload-profile-photo" , isLoggedIn , multerconfig.single('profilePhoto') , async (req , res) => {
    try {
        console.log("File received:", req.file); // Debug line
        
        if (!req.file) {
            return res.status(400).send("No file uploaded. Please select an image file.");
        }
        
        const userId = req.user.userid;
        const profilePhoto = req.file.filename;
        await userModel.findByIdAndUpdate(userId, { profilePhoto });
        res.redirect('/profile');
    } catch (error) {
        res.status(500).send("Error uploading profile photo: " + error.message);
    }
});
// Delete post route
app.post('/delete/:postId', isLoggedIn, async (req, res) => {
    try {
        const postId = req.params.postId;
        const userId = req.user.userid;
        
        // Check if user owns this post
        const post = await postModel.findById(postId);
        if (!post) {
            return res.status(404).send("Post not found");
        }
        
        if (post.user.toString() !== userId) {
            return res.status(403).send("You can only delete your own posts");
        }
        
        // Delete the post
        await postModel.findByIdAndDelete(postId);
        
        // Remove post from user's posts array
        await userModel.findByIdAndUpdate(userId, {
            $pull: { posts: postId }
        });
        
        res.redirect('/profile');
    } catch (error) {
        res.status(500).send("Error deleting post: " + error.message);
    }
});

app.listen(3000, () => {
    console.log('Server is running on port 3000');
});